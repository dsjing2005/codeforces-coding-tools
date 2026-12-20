#include "practice.h"
#include "recommend.h"
#include "reflection.h"

#include <algorithm>
#include <set>
#include <vector>

namespace {

constexpr int reminderSeconds = 30 * 60;

const char *periodStart = R"(
    coverage_anchor + (((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date
                        - coverage_anchor) / 14) * 14
)";

const char *currentRating = R"(
    COALESCE((SELECT rating FROM profiles WHERE id=1),
             (SELECT new_rating FROM rating_changes WHERE profile_id=1
              ORDER BY updated_at DESC, contest_id DESC LIMIT 1), 800)
)";

void lockProfile(Database &db) {
    if (db.execSqlSync("SELECT id FROM profiles WHERE id=1 FOR UPDATE").empty()) {
        throw ApiError(409, "请先绑定 Codeforces handle");
    }
}

std::set<std::string> tagsFrom(const JsonValue &values) {
    std::set<std::string> tags;
    for (const auto &value : values) {
        tags.insert(value.asString());
    }
    return tags;
}

practice::PracticePlan practicePlan(Database &db, const std::string &period) {
    const int rating = db.execSqlSync(std::string("SELECT ") + currentRating)[0][0].as<int>();
    const int base = std::max(800, ((rating + 50) / 100) * 100);
    const auto rows = db.execSqlSync(R"(
        WITH events AS (
            SELECT problem_id,submitted_at AS activity,verdict FROM submissions
            WHERE profile_id=1 AND verdict NOT IN ('TESTING','SKIPPED')
            UNION ALL
            SELECT i.problem_id,i.skipped_at,NULL FROM practice_items i
            JOIN practice_sessions s ON s.id=i.session_id
            WHERE s.profile_id=1 AND i.skipped_at IS NOT NULL
        ), recent AS (
            SELECT p.id,coalesce(min(e.activity) FILTER (WHERE e.verdict='OK'),max(e.activity)) AS activity,
                   bool_or(e.verdict IS NULL) AS skipped, count(e.verdict) AS attempts,
                   bool_or(e.verdict='OK') AS accepted
            FROM events e JOIN problems p ON p.id=e.problem_id
            WHERE p.rating BETWEEN $1::int-200 AND $1::int+200
            GROUP BY p.id
            ORDER BY activity DESC,p.id LIMIT 12
        ), results AS (
            -- Multiple valid solutions do not identify which skill caused a failure.
            SELECT r.id,r.activity,coalesce(k.topic,practice_primary_topic(p.tags,m.topics)) AS topic,
                   coalesce(k.skill_key,'') AS skill,
                   CASE WHEN r.accepted AND (
                       SELECT x.verdict FROM submissions x
                       WHERE x.profile_id=1 AND x.problem_id=r.id AND x.verdict NOT IN ('TESTING','SKIPPED')
                       ORDER BY x.submitted_at,x.cf_submission_id LIMIT 1
                   )='OK' THEN 'easy'
                   WHEN NOT coalesce(r.accepted,false) AND (r.skipped OR r.attempts>=3)
                        AND NOT EXISTS (
                            SELECT 1 FROM submissions x WHERE x.profile_id=1 AND x.problem_id=r.id
                              AND (x.verdict IS NULL OR x.verdict='TESTING')
                        ) THEN 'blocked'
                   ELSE 'neutral' END AS outcome
            FROM recent r JOIN problems p ON p.id=r.id
            LEFT JOIN problem_skill_summary m USING (contest_id,problem_index)
            LEFT JOIN practice_skills k ON jsonb_array_length(m.skills)=1 AND k.skill_key=m.skills->>0
        )
        SELECT outcome,skill, CASE WHEN NOT EXISTS (
            SELECT 1 FROM practice_sessions s WHERE s.profile_id=1 AND s.period_start=$2::date
              AND s.recommendation->'reinforcement'->>'topic'=r.topic
        ) THEN coalesce(topic,'') ELSE '' END AS topic
        FROM results r ORDER BY activity DESC,id
    )", base, period);
    std::vector<practice::Performance> history;
    for (const auto &row : rows) {
        const auto outcome = row["outcome"].as<std::string>();
        using practice::Outcome;
        history.push_back({row["topic"].as<std::string>(), outcome == "easy" ? Outcome::easy :
            outcome == "blocked" ? Outcome::blocked : Outcome::neutral, row["skill"].as<std::string>()});
    }
    return practice::planPractice(base, history);
}

JsonValue feedbackSnapshot(const practice::FocusNote &note, int target) {
    const auto &feedback = *note.feedback;
    JsonValue result;
    result["session"] = std::to_string(feedback.session);
    result["position"] = feedback.position;
    result["contest"] = Json::Int64(feedback.contest);
    result["index"] = feedback.index;
    result["rating"] = feedback.rating;
    result["attempts"] = feedback.attempts;
    result["outcome"] = feedback.outcome;
    result["aim"] = feedback.aim(target);
    result["retry"] = note.isRetry();
    return result;
}

JsonValue recommendationSnapshot(const practice::PracticePlan &plan, const practice::Selection &selection) {
    JsonValue snapshot;
    snapshot["base"] = plan.base;
    snapshot["sample"] = plan.sample;
    snapshot["easy"] = plan.easy;
    snapshot["blocked"] = plan.blocked;
    if (selection.focus.feedback) snapshot["feedback"] = feedbackSnapshot(selection.focus, plan.target);
    const auto &topic = selection.reinforcement;
    if (!topic.topic.empty()) {
        auto &detail = snapshot["reinforcement"];
        detail["topic"] = topic.topic;
        if (!topic.skill.empty()) detail["skill"] = topic.skill;
        detail["sample"] = topic.sample;
        detail["blocked"] = topic.blocked;
    }
    return snapshot;
}

void addDiagnoses(Database &db, practice::FocusQueue &queue) {
    const auto diagnoses = db.execSqlSync(R"(
        SELECT d.session_id,d.position,d.problem_id,d.topic,d.run_id,d.schedule,coalesce(d.skill_key,'') AS skill,
               (coalesce(k.exact_match_only,false) OR
                  (r.focus_state IS NOT DISTINCT FROM 'confirmed' AND d.skill_key IS NOT NULL)) AS exact_only,
               d.previous_variants,
               CASE WHEN d.feedback_outcome IN ('accepted','blocked','skipped') THEN d.feedback_session END AS feedback_session,
               d.feedback_position,p.contest_id,p.problem_index,
               d.feedback_rating,d.feedback_attempts,d.feedback_outcome
        FROM diagnostic_follow_ups d LEFT JOIN practice_skills k ON k.skill_key=d.skill_key
        JOIN practice_review_runs r ON r.id=d.run_id
        LEFT JOIN problems p ON p.id=d.feedback_problem_id
        WHERE d.profile_id=1 AND d.schedule NOT IN ('expired','inactive','superseded')
          AND d.last_activity>=CURRENT_TIMESTAMP-INTERVAL '14 days'
        ORDER BY d.feedback_assigned ASC NULLS FIRST,d.completed_at DESC,d.run_id DESC
    )");
    for (const auto &row : diagnoses) {
        practice::FocusNote note{row["session_id"].as<std::int64_t>(), row["position"].as<int>(),
            row["problem_id"].as<std::int64_t>(), row["topic"].as<std::string>(),
            row["run_id"].as<std::int64_t>(), row["skill"].as<std::string>(), row["exact_only"].as<bool>()};
        if (!note.skill.empty()) queue.reservedSkills.insert(note.skill);
        queue.reservedProblems.insert(note.problem);
        for (const auto &id : decodeJson(row["previous_variants"].as<std::string>())) {
            queue.reservedProblems.insert(id.asInt64());
        }
        if (row["schedule"].as<std::string>() != "ready") continue;
        if (!row["feedback_session"].isNull()) {
            note.feedback = practice::Feedback{row["feedback_session"].as<std::int64_t>(),
                row["feedback_position"].as<int>(), row["contest_id"].as<std::int64_t>(),
                row["problem_index"].as<std::string>(), row["feedback_rating"].as<int>(),
                row["feedback_attempts"].as<int>(), row["feedback_outcome"].as<std::string>()};
        }
        queue.notes.push_back(std::move(note));
    }
}

void applyRecentFeedback(Database &db, practice::FocusQueue &queue) {
    const auto recent = db.execSqlSync(R"(
        WITH latest AS (
            SELECT DISTINCT ON (focus_skill) f.*
            FROM practice_follow_ups f
            WHERE f.profile_id=1 AND focus_skill IS NOT NULL
              AND greatest(recommended_at,outcome_at)>=CURRENT_TIMESTAMP-INTERVAL '14 days'
            ORDER BY focus_skill,recommended_at DESC,session_id DESC,position DESC
        )
        SELECT l.session_id,l.position,l.problem_id,l.topic,l.focus_skill,l.recommended_rating,
               l.outcome,l.attempts,p.contest_id,p.problem_index,l.focus_diagnosis_run_id,
               l.focus_diagnosis_run_id IS NULL AND l.ended_at IS NOT NULL AND l.outcome IN ('blocked','skipped')
                 AND NOT coalesce((s.recommendation->'feedback'->>'retry')::boolean,false)
                 AND NOT EXISTS (
                    SELECT 1 FROM submissions x JOIN problems solved ON solved.id=x.problem_id
                    JOIN problem_skills mark USING (contest_id,problem_index)
                    WHERE x.profile_id=l.profile_id AND mark.skill_key=l.focus_skill
                      AND x.verdict='OK' AND x.submitted_at>=l.recommended_at
                 ) AS retry
        FROM latest l JOIN problems p ON p.id=l.problem_id JOIN practice_sessions s ON s.id=l.session_id
        ORDER BY l.recommended_at,l.session_id
    )");
    for (const auto &row : recent) {
        const auto skill = row["focus_skill"].as<std::string>();
        const practice::Feedback feedback{row["session_id"].as<std::int64_t>(), row["position"].as<int>(),
            row["contest_id"].as<std::int64_t>(), row["problem_index"].as<std::string>(),
            row["recommended_rating"].as<int>(), row["attempts"].as<int>(), row["outcome"].as<std::string>()};
        if (queue.reservedSkills.count(skill)) {
            // A new round resets progress. If opened on the latest blocked exercise
            // itself, keep its difficulty limit until the round has its own feedback.
            if (feedback.needsSupport()) {
                for (auto &note : queue.notes) {
                    if (note.diagnosisRun && note.exactMatchOnly && !note.feedback && note.skill == skill &&
                        note.session == feedback.session && note.position == feedback.position) {
                        note.feedback = feedback;
                    }
                }
            }
            continue;
        }
        // Unowned notes and automatic reinforcement can get one no-harder retry.
        if (!row["focus_diagnosis_run_id"].isNull() || feedback.outcome == "accepted") continue;
        queue.reservedSkills.insert(skill);
        queue.reservedProblems.insert(row["problem_id"].as<std::int64_t>());
        if (!row["retry"].as<bool>()) continue;
        queue.notes.push_back({feedback.session, feedback.position, row["problem_id"].as<std::int64_t>(),
                              row["topic"].as<std::string>(), 0, skill, true, feedback});
    }
}

practice::FocusQueue focusQueue(Database &db) {
    practice::FocusQueue queue;
    addDiagnoses(db, queue);
    applyRecentFeedback(db, queue);
    const auto rows = db.execSqlSync(R"(
        SELECT i.session_id,i.position,i.problem_id,i.reflection
        FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id
        LEFT JOIN practice_reviews c ON c.session_id=i.session_id AND c.position=i.position
        WHERE s.profile_id=1 AND i.reflection_used_at IS NULL
          AND i.reflection_updated_at>=CURRENT_TIMESTAMP-INTERVAL '14 days'
          AND (c.state IS NULL OR c.state='failed')
          AND NOT EXISTS (
            SELECT 1 FROM practice_review_runs r
            WHERE r.session_id=i.session_id AND r.position=i.position AND r.reflection=i.reflection
              AND r.focus_state IS NOT NULL
          )
          AND NOT EXISTS (
            SELECT 1 FROM diagnostic_follow_ups d
            WHERE d.profile_id=s.profile_id AND d.session_id=i.session_id AND d.position=i.position AND d.is_current
          )
        ORDER BY i.reflection_updated_at DESC,i.session_id DESC,i.position
    )");
    for (const auto &row : rows) {
        for (const auto &point : practice::weakPoints(row["reflection"].as<std::string>())) {
            if (queue.reservedSkills.count(point.skill)) continue;
            queue.notes.push_back({row["session_id"].as<std::int64_t>(), row["position"].as<int>(),
                                   row["problem_id"].as<std::int64_t>(), point.topic, 0, point.skill});
        }
    }
    return queue;
}

JsonValue practiceTopics(Database &db, const std::string &period) {
    auto topics = queryJson(db, R"(
        SELECT to_jsonb(target_tags) FROM coverage_periods WHERE profile_id=1 AND starts_on=$1::date
    )", period);
    return topics.isNull() ? topicList() : topics;
}

practice::Coverage periodCoverage(Database &db, const std::string &period) {
    practice::Coverage coverage;
    coverage.uncovered = tagsFrom(practiceTopics(db, period));
    const auto covered = db.execSqlSync(R"(
        SELECT i.coverage_topic,coalesce(m.skills,'[]'::jsonb) AS skills FROM practice_items i
        JOIN practice_sessions s ON s.id=i.session_id
        JOIN problems p ON p.id=i.problem_id
        LEFT JOIN problem_skill_summary m ON m.contest_id=p.contest_id AND m.problem_index=p.problem_index
        WHERE s.profile_id=1 AND s.period_start=$1::date AND i.coverage_topic IS NOT NULL
    )", period);
    for (const auto &row : covered) {
        const auto topic = row["coverage_topic"].as<std::string>();
        coverage.uncovered.erase(topic);
        ++coverage.counts[topic];
        for (const auto &key : decodeJson(row["skills"].as<std::string>())) coverage.skills.insert(key.asString());
    }
    return coverage;
}

// A period freezes its coverage goals, not which catalog topics can be practiced.
std::vector<practice::Candidate> practiceCandidates(Database &db, const std::string &period, int target) {
    const auto rows = db.execSqlSync(R"(
        WITH recommended AS (
            SELECT i.problem_id, bool_or(s.period_start=$1::date) AS repeated,
                   coalesce(floor(extract(epoch FROM max(s.recommended_at)))::bigint,0) AS last
            FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id
            WHERE s.profile_id=1 GROUP BY i.problem_id
        -- Keep generic plans from re-aggregating the skill catalog for every candidate.
        ), catalog AS MATERIALIZED (
            SELECT p.id,p.contest_id,p.problem_index,p.title,p.rating,p.tags,r.repeated,r.last,
                   marked.skills,marked.topics
            FROM problems p LEFT JOIN recommended r ON r.problem_id=p.id
            LEFT JOIN problem_skill_summary marked USING (contest_id,problem_index)
            WHERE p.in_catalog AND p.rating>=800 AND p.rating BETWEEN $3::int AND $4::int
        )
        SELECT p.id,p.contest_id,p.problem_index,p.title,p.rating,to_jsonb(p.tags) AS tags,
               EXISTS (SELECT 1 FROM submissions x WHERE x.profile_id=1 AND x.problem_id=p.id
                       AND x.verdict IS DISTINCT FROM 'SKIPPED') AS tried,
               coalesce(p.repeated,false) AS repeated,coalesce(p.last,0) AS last,
               hashtext($1::date::text || '/' || p.contest_id || '/' || p.problem_index) AS rotation,
               coalesce(p.skills,'[]'::jsonb) AS skills,
               coalesce(practice_primary_topic(p.tags,p.topics),'') AS coverage_topic
        FROM catalog p
        WHERE p.tags && ARRAY(SELECT jsonb_array_elements_text($2::jsonb)) AND NOT EXISTS (
            SELECT 1 FROM submissions x WHERE x.profile_id=1 AND x.problem_id=p.id AND x.verdict='OK'
        )
    )", period, encodeJson(topicList()), target - practice::maxRatingWindow, target + practice::maxRatingWindow);
    std::vector<practice::Candidate> candidates;
    candidates.reserve(rows.size());
    for (const auto &row : rows) {
        candidates.push_back({row["id"].as<std::int64_t>(), row["contest_id"].as<std::int64_t>(),
            row["problem_index"].as<std::string>(), row["rating"].as<int>(),
            tagsFrom(decodeJson(row["tags"].as<std::string>())), row["tried"].as<bool>(),
            row["repeated"].as<bool>(), row["last"].as<std::int64_t>(),
            tagsFrom(decodeJson(row["skills"].as<std::string>())), row["coverage_topic"].as<std::string>(),
            row["title"].as<std::string>(), row["rotation"].as<int>()});
    }
    return candidates;
}

}  // namespace

JsonValue practiceCoverage(Database &db) {
    const auto rows = db.execSqlSync(std::string("SELECT ") + periodStart + " FROM profiles WHERE id=1");
    if (rows.empty()) return JsonValue();
    const auto period = rows[0][0].as<std::string>();
    const auto difficulty = practicePlan(db, period).target;
    return queryJson(db, R"(
        WITH target AS (
            SELECT $1::date AS start,ARRAY(SELECT jsonb_array_elements_text($2::jsonb)) AS tags,
                   $3::int AS difficulty
        ), covered AS (
            SELECT DISTINCT i.coverage_topic AS tag FROM practice_items i
            JOIN practice_sessions s ON s.id=i.session_id
            JOIN target t ON t.start=s.period_start WHERE s.profile_id=1
        ), available AS (
            SELECT practice_primary_topic(p.tags,m.topics) AS tag,
                   min(abs(p.rating-t.difficulty)) AS distance
            FROM target t JOIN problems p ON p.tags && t.tags
            LEFT JOIN problem_skill_summary m USING (contest_id,problem_index)
            WHERE p.in_catalog AND p.rating>=800 AND abs(p.rating-t.difficulty)<=$4::int AND NOT EXISTS (
                SELECT 1 FROM submissions x WHERE x.profile_id=1 AND x.problem_id=p.id AND x.verdict='OK'
            )
            GROUP BY tag
        )
        SELECT jsonb_build_object('start',t.start,'end',t.start+13,'target',t.difficulty,'topics',(
            SELECT jsonb_agg(jsonb_build_object('name',goal.tag,'covered',c.tag IS NOT NULL,
                     'distance',a.distance,
                     'available',CASE WHEN a.tag IS NULL THEN 'none' WHEN a.distance<=$5::int THEN 'near' ELSE 'far' END)
                     ORDER BY goal.ord)
            FROM unnest(t.tags) WITH ORDINALITY AS goal(tag,ord)
            LEFT JOIN covered c ON c.tag=goal.tag
            LEFT JOIN available a ON a.tag=goal.tag
        )) FROM target t
    )", period, encodeJson(practiceTopics(db, period)), difficulty, practice::maxRatingWindow, practice::coverageWindow);
}

JsonValue topicList() {
    JsonValue tags(Json::arrayValue);
    for (const auto *tag : {"implementation", "math", "greedy", "brute force",
        "sortings", "binary search", "two pointers", "data structures", "dp", "graphs",
        "dfs and similar", "strings", "number theory", "combinatorics",
        "constructive algorithms", "bitmasks", "trees", "geometry", "games", "divide and conquer"}) {
        tags.append(tag);
    }
    return tags;
}

JsonValue practiceSession(Database &db, std::int64_t sessionId) {
    return queryJson(db, R"(
        SELECT jsonb_build_object('id',s.id::text,'target',s.target_rating,'recommendation',s.recommendation,
             'start',extract(epoch FROM s.recommended_at),'period',s.period_start,
             'end',extract(epoch FROM s.ended_at),'reminderAfter',$2::integer,'items',coalesce((
                 SELECT jsonb_agg(jsonb_build_object(
                     'position',i.position,'contest',p.contest_id,'index',p.problem_index,
                     'title',p.title,'rating',i.recommended_rating,'tags',i.recommended_tags,
                     'coverageTopic',i.coverage_topic,'skillLabels',ARRAY(
                         SELECT sk.label FROM problem_skills ps JOIN practice_skills sk USING (skill_key)
                         WHERE ps.contest_id=p.contest_id AND ps.problem_index=p.problem_index
                         ORDER BY ps.skill_key
                     ),
                     'newTags', ARRAY(
                         SELECT i.coverage_topic FROM coverage_periods c
                         WHERE c.profile_id=s.profile_id AND c.starts_on=s.period_start
                           AND i.coverage_topic=ANY(c.target_tags) AND NOT EXISTS (
                             SELECT 1 FROM practice_items prior JOIN practice_sessions earlier
                                 ON earlier.id=prior.session_id
                             WHERE earlier.profile_id=s.profile_id AND earlier.period_start=s.period_start
                               AND (earlier.id<s.id OR (earlier.id=s.id AND prior.position<i.position))
                               AND i.coverage_topic=prior.coverage_topic
                         )
                     ), 'reflection',i.reflection,'skipped',i.skipped_at IS NOT NULL,'focusTopic',i.focus_topic,
                     'focusSkill',k.skill_key,'focusSkillLabel',k.label,
                     'focusRationale',mark.rationale,'focusReference',mark.reference_url,
                     'focusRequirement',mark.practice_requirement,'focusMistake',mark.common_mistake,
                     'reminderAcknowledged',i.reminder_ack_at IS NOT NULL,
                     'acceptedAt',extract(epoch FROM i.accepted_at),
                     'attempts',i.total,'elapsed',i.elapsed_seconds,'running',i.is_running)
                     ORDER BY i.position)
                 FROM practice_progress i JOIN problems p ON p.id=i.problem_id
                 LEFT JOIN practice_skills k ON k.skill_key=coalesce(i.focus_skill,
                     CASE WHEN i.position=1 THEN s.recommendation->'reinforcement'->>'skill' END)
                 LEFT JOIN problem_skills mark ON mark.contest_id=p.contest_id
                     AND mark.problem_index=p.problem_index AND mark.skill_key=k.skill_key
                 WHERE i.session_id=s.id
             ),'[]'::jsonb)) FROM practice_sessions s WHERE s.id=$1 AND s.profile_id=1
    )", sessionId, reminderSeconds);
}

JsonValue makePractice(Database &db) {
    const auto sessionId = transact(db, [](Database &tx) {
        lockProfile(tx);
        auto open = tx.execSqlSync("SELECT id FROM practice_sessions WHERE profile_id=1 AND ended_at IS NULL");
        if (!open.empty()) {
            return open[0][0].as<std::int64_t>();
        }
        const auto ready = tx.execSqlSync(R"(
            SELECT count(*) FROM sync_states WHERE profile_id=1 AND last_success_at IS NOT NULL
              AND (scope='catalog' OR (scope='submissions' AND checkpoint @> '{"complete":true}'))
        )")[0][0].as<int>();
        if (ready != 2) {
            throw ApiError(409, "首次同步完成后即可开始刷题");
        }

        const auto period = tx.execSqlSync(std::string("SELECT ") + periodStart +
            " FROM profiles WHERE id=1")[0][0].as<std::string>();
        tx.execSqlSync(R"(
            INSERT INTO coverage_periods(profile_id,starts_on,target_tags)
            VALUES (1,$1::date,ARRAY(SELECT jsonb_array_elements_text($2::jsonb)))
            ON CONFLICT DO NOTHING
        )", period, encodeJson(topicList()));

        const auto plan = practicePlan(tx, period);
        const auto selection = practice::chooseFour(practiceCandidates(tx, period, plan.target), plan,
                                                    periodCoverage(tx, period), focusQueue(tx));
        if (selection.problems.size() != 4) {
            throw ApiError(409, "题库中还有 " + std::to_string(selection.problems.size()) +
                                " 道可选题，需要至少 4 道");
        }
        const auto id = tx.execSqlSync(R"(
            INSERT INTO practice_sessions(profile_id,period_start,target_rating,rule_version,recommended_at,recommendation)
            VALUES (1,$1::date,$2,13,CURRENT_TIMESTAMP,$3::jsonb) RETURNING id
        )", period, plan.target, encodeJson(recommendationSnapshot(plan, selection)))[0][0].as<std::int64_t>();
        int position = 0;
        for (const auto &pick : selection.problems) {
            ++position;
            const auto topic = position == 1 ? selection.focus.topic : std::string{};
            const auto skill = position == 1 && selection.matchedSkill ? selection.focus.skill : std::string{};
            const auto diagnosis = position == 1 ? selection.focus.diagnosisRun : 0;
            tx.execSqlSync(R"(
                INSERT INTO practice_items(session_id,position,problem_id,recommended_rating,recommended_tags,
                                           focus_topic,focus_skill,coverage_topic,focus_diagnosis_run_id)
                SELECT $1,$2::integer,id,rating,tags,nullif($4::text,''),nullif($5::text,''),nullif($6::text,''),
                       nullif($7::bigint,0)
                FROM problems WHERE id=$3
            )", id, position, pick.id, topic, skill, pick.coverageTopic, diagnosis);
        }
        if (!selection.focus.topic.empty() && !selection.focus.isRetry()) {
            tx.execSqlSync(R"(
                UPDATE practice_items SET reflection_used_at=clock_timestamp()
                WHERE session_id=$1 AND position=$2::integer
            )", selection.focus.session, selection.focus.position);
        }
        return id;
    });
    return practiceSession(db, sessionId);
}

void addPracticePreviews(Database &db, JsonValue &history) {
    if (std::none_of(history.begin(), history.end(), [](const JsonValue &entry) {
        return entry["schedule"].asString() == "ready";
    })) return;
    const auto queue = focusQueue(db);
    const auto &notes = queue.notes;
    const auto findNote = [&](const JsonValue &entry) {
        return std::find_if(notes.begin(), notes.end(), [&](const practice::FocusNote &note) {
            return note.diagnosisRun == entry["runId"].asInt64();
        });
    };
    if (std::none_of(history.begin(), history.end(), [&](const JsonValue &entry) {
        return findNote(entry) != notes.end();
    })) return;

    const auto rows = db.execSqlSync(std::string("SELECT ") + periodStart + " FROM profiles WHERE id=1");
    if (rows.empty()) return;
    const auto period = rows[0][0].as<std::string>();
    const auto coverage = periodCoverage(db, period);
    const int target = practicePlan(db, period).target;
    const auto candidates = practiceCandidates(db, period, target);
    const auto next = practice::findFocusMatch(candidates, target, coverage, queue);
    for (auto &entry : history) {
        const auto note = findNote(entry);
        if (note == notes.end()) continue;
        auto &preview = entry["preview"];
        const auto index = static_cast<std::size_t>(note - notes.begin());
        if (const auto match = practice::findFocusMatch(candidates, target, coverage, queue, index)) {
            const auto &candidate = candidates[match->candidate];
            preview["contest"] = Json::Int64(candidate.contest);
            preview["index"] = candidate.index;
            preview["title"] = candidate.title;
            preview["rating"] = candidate.rating;
            preview["matchedSkill"] = match->matchedSkill;
            preview["next"] = next && next->note == index;
            if (note->feedback) preview["feedback"] = feedbackSnapshot(*note, target);
            if (match->matchedSkill && note->exactMatchOnly) {
                preview["commonMistake"] = queryJson(db, R"(
                    SELECT to_jsonb(common_mistake) FROM problem_skills
                    WHERE contest_id=$1 AND problem_index=$2 AND skill_key=$3
                )", candidate.contest, candidate.index, note->skill);
            }
        }
    }
}

void applyPracticeResults(Database &tx) {
    tx.execSqlSync(R"(
        UPDATE practice_timer_segments t SET stopped_at=clock_timestamp()
        FROM practice_progress i WHERE t.session_id=i.session_id AND t.item_position=i.position
          AND i.ended_at IS NULL AND t.stopped_at IS NULL
          AND (i.accepted_at IS NOT NULL OR i.skipped_at IS NOT NULL)
    )");
    tx.execSqlSync(R"(
        UPDATE practice_sessions s SET ended_at=clock_timestamp()
        WHERE s.profile_id=1 AND s.ended_at IS NULL AND NOT EXISTS (
            SELECT 1 FROM practice_progress i WHERE i.session_id=s.id AND i.accepted_at IS NULL
              AND i.skipped_at IS NULL
        )
    )");
}

void savePracticeReflection(Database &tx, std::int64_t sessionId, int position,
                            const std::string &reflection) {
    if (reflection.size() > 8000 || reflection.find('\0') != std::string::npos) {
        throw ApiError(400, "每题想法最多 2000 字");
    }
    // Retain the question history, but don't reuse answers to a different note.
    tx.execSqlSync(R"(
        UPDATE practice_reviews r SET answer_start=jsonb_array_length(r.answers)
        FROM practice_items i WHERE i.session_id=$1 AND i.position=$2::integer
          AND r.session_id=i.session_id AND r.position=i.position AND i.reflection<>$3::text
          AND r.answer_start<jsonb_array_length(r.answers)
    )", sessionId, position, reflection);
    const auto saved = tx.execSqlSync(R"(
        UPDATE practice_items SET reflection=$3::text,
            reflection_updated_at=CASE
                WHEN reflection=$3::text THEN reflection_updated_at
                WHEN $3::text ~ '[^[:space:]]' THEN clock_timestamp()
            END,
            reflection_used_at=CASE WHEN reflection=$3::text THEN reflection_used_at END
        WHERE session_id=$1 AND position=$2::integer AND char_length($3::text)<=2000
        RETURNING position
    )", sessionId, position, reflection);
    if (saved.empty()) {
        throw ApiError(400, "每题想法最多 2000 字");
    }
}

JsonValue updatePractice(Database &db, std::int64_t sessionId, int position,
                         const std::string &action, const std::string &reflection,
                         std::optional<bool> expectLast) {
    transact(db, [&](Database &tx) {
        lockProfile(tx);
        const auto sessions = tx.execSqlSync(R"(
            SELECT ended_at IS NULL AS open FROM practice_sessions WHERE id=$1 AND profile_id=1
        )", sessionId);
        if (sessions.empty()) {
            throw ApiError(404, "没有找到这组练习");
        }
        const bool open = sessions[0][0].as<bool>();
        if (action == "end") {
            if (open) {
                tx.execSqlSync(R"(
                    UPDATE practice_timer_segments SET stopped_at=clock_timestamp()
                    WHERE session_id=$1 AND stopped_at IS NULL
                )", sessionId);
                tx.execSqlSync("UPDATE practice_sessions SET ended_at=clock_timestamp() WHERE id=$1", sessionId);
            }
            return true;
        }
        const auto items = tx.execSqlSync(R"(
            SELECT accepted_at IS NOT NULL AS accepted, skipped_at IS NOT NULL AS skipped,
                   is_running,elapsed_seconds FROM practice_progress WHERE session_id=$1 AND position=$2::integer
        )", sessionId, position);
        if (items.empty()) {
            throw ApiError(404, "没有找到这道练习题");
        }
        const bool canPractice = open && !items[0]["accepted"].as<bool>();
        const bool skipped = items[0]["skipped"].as<bool>();
        if (action == "reflection") {
            savePracticeReflection(tx, sessionId, position, reflection);
        } else if (action == "skip" || action == "undoSkip") {
            if (!canPractice) {
                throw ApiError(409, "此题练习已结束");
            }
            // Sync and other tabs can change the last remaining item before a click arrives.
            if (action == "skip" && !skipped && expectLast.has_value()) {
                const bool last = tx.execSqlSync(R"(
                    SELECT 1 FROM practice_progress WHERE session_id=$1 AND position<>$2::integer
                      AND accepted_at IS NULL AND skipped_at IS NULL LIMIT 1
                )", sessionId, position).empty();
                if (last != *expectLast) {
                    throw ApiError(409, "本组剩余题目已变化，本次未跳过。请核对进度后重试。");
                }
            }
            tx.execSqlSync(R"(
                UPDATE practice_items
                SET skipped_at=CASE WHEN $3='skip' THEN coalesce(skipped_at,clock_timestamp()) ELSE NULL END
                WHERE session_id=$1 AND position=$2::integer
            )", sessionId, position, action);
            if (action == "skip") {
                applyPracticeResults(tx);
            }
        } else if (action == "acknowledgeReminder") {
            if (canPractice && !skipped) {
                if (items[0]["elapsed_seconds"].as<int>() < reminderSeconds) {
                    throw ApiError(409, "这道题还未累计计时 30 分钟");
                }
                tx.execSqlSync(R"(
                    UPDATE practice_items SET reminder_ack_at=coalesce(reminder_ack_at,clock_timestamp())
                    WHERE session_id=$1 AND position=$2::integer
                )", sessionId, position);
            }
        } else if (action == "pause") {
            tx.execSqlSync(R"(
                UPDATE practice_timer_segments SET stopped_at=clock_timestamp()
                WHERE session_id=$1 AND item_position=$2::integer AND stopped_at IS NULL
            )", sessionId, position);
        } else if (action == "start") {
            if (!canPractice || skipped) {
                throw ApiError(409, "此题已结束计时");
            }
            if (!items[0]["is_running"].as<bool>()) {
                tx.execSqlSync(R"(
                    UPDATE practice_timer_segments SET stopped_at=clock_timestamp()
                    WHERE session_id=$1 AND stopped_at IS NULL
                )", sessionId);
                tx.execSqlSync("INSERT INTO practice_timer_segments(session_id,item_position) VALUES($1,$2::integer)",
                               sessionId, position);
            }
        } else {
            throw ApiError(400, "未知的练习操作");
        }
        return true;
    });
    return practiceSession(db, sessionId);
}
