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

int recommendRating(Database &db) {
    const auto rating = db.execSqlSync(std::string("SELECT ") + currentRating)[0][0].as<int>();
    const auto rows = db.execSqlSync(R"(
        WITH external_results AS (
            SELECT p.id, p.rating, max(x.submitted_at) AS activity,
                   CASE
                     WHEN (array_agg(x.verdict ORDER BY x.submitted_at, x.cf_submission_id))[1]='OK'
                       THEN 'easy'
                     WHEN NOT coalesce(bool_or(x.verdict='OK'),false)
                          AND count(*) FILTER (WHERE x.verdict IS NOT NULL AND x.verdict<>'TESTING')>=3
                       THEN 'blocked'
                     ELSE 'neutral'
                   END AS outcome
            FROM submissions x JOIN problems p ON p.id=x.problem_id
            WHERE x.profile_id=1 AND p.rating IS NOT NULL
            GROUP BY p.id
        ),
        results AS (
            SELECT id,rating,activity,outcome,0 AS priority FROM external_results
            UNION ALL
            SELECT problem_id,recommended_rating,greatest(last_attempt_at,skipped_at),
                   CASE
                     WHEN accepted_at IS NOT NULL AND total=1 THEN 'easy'
                     WHEN accepted_at IS NULL AND (skipped_at IS NOT NULL OR settled>=3) THEN 'blocked'
                     ELSE 'neutral'
                   END,1
            FROM practice_progress
            WHERE profile_id=1 AND (skipped_at IS NOT NULL OR total>0)
        )
        SELECT rating,outcome FROM (
            SELECT DISTINCT ON (id) id,rating,activity,outcome
            FROM results ORDER BY id,activity DESC,priority DESC
        ) latest ORDER BY activity DESC,id LIMIT 12
    )");
    std::vector<practice::Performance> history;
    for (const auto &row : rows) {
        const auto outcome = row["outcome"].as<std::string>();
        using practice::Outcome;
        history.push_back({row["rating"].as<int>(), outcome == "easy" ? Outcome::easy :
            outcome == "blocked" ? Outcome::blocked : Outcome::neutral});
    }
    return practice::targetRating(rating, history);
}

std::vector<practice::FocusNote> focusNotes(Database &db) {
    const auto diagnoses = db.execSqlSync(R"(
        SELECT i.session_id,i.position,i.problem_id,m.topic,m.run_id,coalesce(m.skill_key,'') AS skill,
               coalesce(k.exact_match_only,false) AS exact_only
        FROM practice_reviews c
        JOIN practice_items i ON i.session_id=c.session_id AND i.position=c.position
        JOIN LATERAL (
            SELECT id,reflection,completed_at FROM practice_review_runs
            WHERE session_id=c.session_id AND position=c.position ORDER BY id DESC LIMIT 1
        ) r ON r.reflection=i.reflection
        JOIN diagnostic_memory m ON m.run_id=r.id AND m.profile_id=1
        LEFT JOIN practice_skills k ON k.skill_key=m.skill_key
        WHERE c.state='diagnosis' AND m.variant_session_id IS NULL
          AND r.completed_at>=CURRENT_TIMESTAMP-INTERVAL '14 days'
          AND NOT EXISTS (
              SELECT 1 FROM diagnostic_memory prev
                WHERE prev.profile_id=m.profile_id AND prev.problem_id=m.problem_id AND prev.topic=m.topic
                  AND (prev.skill_key=m.skill_key OR
                       (prev.skill_key IS NULL AND m.skill_key IS NULL AND prev.issue_key=m.issue_key))
                  AND prev.variant_session_id IS NOT NULL
          )
        ORDER BY r.completed_at DESC,m.run_id DESC
    )");
    std::vector<practice::FocusNote> notes;
    for (const auto &row : diagnoses) {
        notes.push_back({row["session_id"].as<std::int64_t>(), row["position"].as<int>(),
            row["problem_id"].as<std::int64_t>(), row["topic"].as<std::string>(),
            row["run_id"].as<std::int64_t>(), row["skill"].as<std::string>(), row["exact_only"].as<bool>()});
    }
    const auto rows = db.execSqlSync(R"(
        SELECT i.session_id,i.position,i.problem_id,i.reflection
        FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id
        LEFT JOIN practice_reviews c ON c.session_id=i.session_id AND c.position=i.position
        WHERE s.profile_id=1 AND i.reflection_used_at IS NULL
          AND i.reflection_updated_at>=CURRENT_TIMESTAMP-INTERVAL '14 days'
          AND (c.state IS NULL OR c.state='failed')
        ORDER BY i.reflection_updated_at DESC,i.session_id DESC,i.position
    )");
    for (const auto &row : rows) {
        for (const auto &tag : practice::weakTopics(row["reflection"].as<std::string>())) {
            notes.push_back({row["session_id"].as<std::int64_t>(), row["position"].as<int>(),
                             row["problem_id"].as<std::int64_t>(), tag, 0, {}});
        }
    }
    return notes;
}

JsonValue practiceTopics(Database &db, const std::string &period) {
    auto topics = queryJson(db, R"(
        SELECT to_jsonb(target_tags) FROM coverage_periods WHERE profile_id=1 AND starts_on=$1::date
    )", period);
    return topics.isNull() ? topicList() : topics;
}

std::set<std::string> uncoveredTopics(Database &db, const std::string &period, const JsonValue &topics) {
    auto uncovered = tagsFrom(topics);
    const auto covered = db.execSqlSync(R"(
        SELECT DISTINCT i.coverage_topic FROM practice_items i
        JOIN practice_sessions s ON s.id=i.session_id
        WHERE s.profile_id=1 AND s.period_start=$1::date AND i.coverage_topic IS NOT NULL
    )", period);
    for (const auto &row : covered) uncovered.erase(row[0].as<std::string>());
    return uncovered;
}

std::vector<practice::Candidate> practiceCandidates(Database &db, const std::string &period, const JsonValue &topics,
                                                    int target) {
    const auto rows = db.execSqlSync(R"(
        WITH recommended AS (
            SELECT i.problem_id, bool_or(s.period_start=$1::date) AS repeated,
                   coalesce(floor(extract(epoch FROM max(s.recommended_at)))::bigint,0) AS last
            FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id
            WHERE s.profile_id=1 GROUP BY i.problem_id
        )
        SELECT p.id,p.contest_id,p.problem_index,p.title,p.rating,to_jsonb(p.tags) AS tags,
               EXISTS (SELECT 1 FROM submissions x WHERE x.profile_id=1 AND x.problem_id=p.id) AS tried,
               coalesce(r.repeated,false) AS repeated,coalesce(r.last,0) AS last,
               coalesce(marked.skills,'[]'::jsonb) AS skills,
               coalesce(practice_primary_topic(p.tags,marked.topics),'') AS coverage_topic
        FROM problems p LEFT JOIN recommended r ON r.problem_id=p.id
        LEFT JOIN problem_skill_summary marked USING (contest_id,problem_index)
        WHERE p.in_catalog AND p.rating>=800 AND p.rating BETWEEN $3::int AND $4::int AND
          p.tags && ARRAY(SELECT jsonb_array_elements_text($2::jsonb)) AND NOT EXISTS (
            SELECT 1 FROM submissions x WHERE x.profile_id=1 AND x.problem_id=p.id AND x.verdict='OK'
        )
    )", period, encodeJson(topics), target - practice::maxRatingWindow, target + practice::maxRatingWindow);
    std::vector<practice::Candidate> candidates;
    candidates.reserve(rows.size());
    for (const auto &row : rows) {
        candidates.push_back({row["id"].as<std::int64_t>(), row["contest_id"].as<std::int64_t>(),
            row["problem_index"].as<std::string>(), row["rating"].as<int>(),
            tagsFrom(decodeJson(row["tags"].as<std::string>())), row["tried"].as<bool>(),
            row["repeated"].as<bool>(), row["last"].as<std::int64_t>(),
            tagsFrom(decodeJson(row["skills"].as<std::string>())), row["coverage_topic"].as<std::string>(),
            row["title"].as<std::string>()});
    }
    return candidates;
}

JsonValue coverage(Database &db) {
    return queryJson(db, std::string(R"(
        WITH period AS (
            SELECT id, )") + periodStart + R"( AS start FROM profiles WHERE id=1
        ), target AS (
            SELECT p.start,
                   coalesce(c.target_tags,ARRAY(SELECT jsonb_array_elements_text($1::jsonb))) AS tags,
                   coalesce((SELECT target_rating FROM practice_sessions
                             WHERE profile_id=1 AND period_start=p.start
                             ORDER BY recommended_at DESC LIMIT 1),
                             greatest(800, trunc(()" + currentRating + R"( + 50) / 100) * 100)) AS difficulty
            FROM period p LEFT JOIN coverage_periods c ON c.profile_id=p.id AND c.starts_on=p.start
        ), covered AS (
            SELECT DISTINCT i.coverage_topic AS tag FROM practice_items i
            JOIN practice_sessions s ON s.id=i.session_id
            JOIN target t ON t.start=s.period_start WHERE s.profile_id=1
        ), available AS (
            SELECT practice_primary_topic(p.tags,m.topics) AS tag,
                   bool_or(abs(p.rating-t.difficulty)<=$2::int) AS near
            FROM target t JOIN problems p ON p.tags && t.tags
            LEFT JOIN problem_skill_summary m USING (contest_id,problem_index)
            WHERE p.in_catalog AND p.rating>=800 AND abs(p.rating-t.difficulty)<=$3::int AND NOT EXISTS (
                SELECT 1 FROM submissions x WHERE x.profile_id=1 AND x.problem_id=p.id AND x.verdict='OK'
            )
            GROUP BY tag
        )
        SELECT jsonb_build_object('start',t.start,'end',t.start+13,'topics',(
            SELECT jsonb_agg(jsonb_build_object('name',goal.tag,'covered',c.tag IS NOT NULL,
                     'available',CASE WHEN a.tag IS NULL THEN 'none' WHEN a.near THEN 'near' ELSE 'far' END)
                     ORDER BY goal.ord)
            FROM unnest(t.tags) WITH ORDINALITY AS goal(tag,ord)
            LEFT JOIN covered c ON c.tag=goal.tag
            LEFT JOIN available a ON a.tag=goal.tag
        )) FROM target t
    )", encodeJson(topicList()), practice::preferredRatingWindow, practice::maxRatingWindow);
}

std::int64_t latestSession(Database &db) {
    const auto rows = db.execSqlSync(R"(
        SELECT id FROM practice_sessions WHERE profile_id=1
        ORDER BY (ended_at IS NULL) DESC, recommended_at DESC,id DESC LIMIT 1
    )");
    return rows.empty() ? 0 : rows[0][0].as<std::int64_t>();
}

}  // namespace

JsonValue topicList() {
    JsonValue tags(Json::arrayValue);
    for (const auto *tag : {"implementation", "math", "greedy", "brute force",
        "sortings", "binary search", "two pointers", "data structures", "dp", "graphs",
        "dfs and similar", "strings", "number theory", "combinatorics"}) {
        tags.append(tag);
    }
    return tags;
}

JsonValue practiceSession(Database &db, std::int64_t sessionId) {
    return queryJson(db, R"(
        SELECT jsonb_build_object('id',s.id::text,'target',s.target_rating,
             'start',extract(epoch FROM s.recommended_at),'period',s.period_start,
             'end',extract(epoch FROM s.ended_at),'reminderAfter',$2::integer,'items',coalesce((
                 SELECT jsonb_agg(jsonb_build_object(
                     'position',i.position,'contest',p.contest_id,'index',p.problem_index,
                     'title',p.title,'rating',i.recommended_rating,'tags',i.recommended_tags,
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
                 LEFT JOIN practice_skills k ON k.skill_key=i.focus_skill
                 LEFT JOIN problem_skills mark ON mark.contest_id=p.contest_id
                     AND mark.problem_index=p.problem_index AND mark.skill_key=i.focus_skill
                 WHERE i.session_id=s.id
             ),'[]'::jsonb)) FROM practice_sessions s WHERE s.id=$1 AND s.profile_id=1
    )", sessionId, reminderSeconds);
}

JsonValue dashboard(Database &db) {
    auto data = queryJson(db, R"(
        SELECT jsonb_build_object(
            'profile', (SELECT jsonb_build_object('handle',handle,'rating',rating,
                         'maxRating',max_rating) FROM profiles WHERE id=1),
            'sync', coalesce((
                SELECT jsonb_object_agg(scope,jsonb_build_object('status',status,
                       'started',extract(epoch FROM started_at),'success',extract(epoch FROM last_success_at),
                       'error',last_error,'checkpoint',checkpoint))
                FROM sync_states WHERE profile_id=1
            ),'{}'::jsonb)
        )
    )");
    const auto &sync = static_cast<const JsonValue &>(data)["sync"];
    data["ready"] = sync["submissions"]["checkpoint"].get("complete", false).asBool()
        && !sync["submissions"]["success"].isNull()
        && !sync["catalog"]["success"].isNull();
    data["coverage"] = data["profile"].isNull() ? JsonValue() : coverage(db);
    const auto sessionId = latestSession(db);
    data["session"] = sessionId ? practiceSession(db, sessionId) : JsonValue();
    data["history"] = queryJson(db, R"(
        SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id',id::text,'start',extract(epoch FROM recommended_at),'end',extract(epoch FROM ended_at),
            'target',target_rating) ORDER BY recommended_at DESC,id DESC),'[]'::jsonb)
        FROM (SELECT * FROM practice_sessions WHERE profile_id=1
              ORDER BY recommended_at DESC,id DESC LIMIT 30) recent
    )");
    data["ratings"] = queryJson(db, R"(
        SELECT coalesce(jsonb_agg(jsonb_build_object('id',contest_id,'name',contest_name,'rank',rank,
             'old',old_rating,'new',new_rating,'at',extract(epoch FROM updated_at))
             ORDER BY updated_at DESC,contest_id DESC),'[]'::jsonb)
        FROM (SELECT * FROM rating_changes WHERE profile_id=1
              ORDER BY updated_at DESC,contest_id DESC LIMIT 20) recent
    )");
    data["submissions"] = queryJson(db, R"(
        SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.cf_submission_id::text,
             'contest',x.cf_contest_id,'index',x.cf_problem_index,'title',p.title,'language',x.programming_language,
             'verdict',x.verdict,'at',extract(epoch FROM x.submitted_at))
             ORDER BY x.submitted_at DESC,x.cf_submission_id DESC),'[]'::jsonb)
        FROM (SELECT * FROM submissions WHERE profile_id=1
              ORDER BY submitted_at DESC,cf_submission_id DESC LIMIT 30) x
        LEFT JOIN problems p ON p.id=x.problem_id
    )");
    return data;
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

        const auto topics = practiceTopics(tx, period);
        const int target = recommendRating(tx);
        const auto selection = practice::chooseFour(practiceCandidates(tx, period, topics, target), target,
                                                    uncoveredTopics(tx, period, topics), focusNotes(tx));
        if (selection.problems.size() != 4) {
            throw ApiError(409, "题库中还有 " + std::to_string(selection.problems.size()) +
                                " 道可选题，需要至少 4 道");
        }
        const auto id = tx.execSqlSync(R"(
            INSERT INTO practice_sessions(profile_id,period_start,target_rating,rule_version,recommended_at)
            VALUES (1,$1::date,$2,6,CURRENT_TIMESTAMP) RETURNING id
        )", period, target)[0][0].as<std::int64_t>();
        int position = 0;
        for (const auto &pick : selection.problems) {
            ++position;
            const auto topic = position == 1 ? selection.focus.topic : std::string{};
            const auto skill = position == 1 && selection.matchedSkill ? selection.focus.skill : std::string{};
            tx.execSqlSync(R"(
                INSERT INTO practice_items(session_id,position,problem_id,recommended_rating,recommended_tags,
                                           focus_topic,focus_skill,coverage_topic)
                SELECT $1,$2::integer,id,rating,tags,nullif($4::text,''),nullif($5::text,''),nullif($6::text,'')
                FROM problems WHERE id=$3
            )", id, position, pick.id, topic, skill, pick.coverageTopic);
        }
        if (!selection.focus.topic.empty()) {
            tx.execSqlSync(R"(
                UPDATE practice_items SET reflection_used_at=clock_timestamp()
                WHERE session_id=$1 AND position=$2::integer
            )", selection.focus.session, selection.focus.position);
            if (selection.focus.diagnosisRun) {
                tx.execSqlSync(R"(
                    UPDATE diagnostic_memory SET variant_session_id=$1,variant_position=1
                    WHERE run_id=$2 AND profile_id=1
                )", id, selection.focus.diagnosisRun);
            }
        }
        return id;
    });
    return practiceSession(db, sessionId);
}

void addPracticePreviews(Database &db, JsonValue &history) {
    const auto pending = [](const JsonValue &entry) { return entry["variantStatus"].asString() == "unassigned"; };
    if (std::none_of(history.begin(), history.end(), pending)) return;
    const auto notes = focusNotes(db);
    const auto findNote = [&](const JsonValue &entry) {
        return std::find_if(notes.begin(), notes.end(), [&](const practice::FocusNote &note) {
            return note.diagnosisRun == entry["runId"].asInt64();
        });
    };
    if (std::none_of(history.begin(), history.end(), [&](const JsonValue &entry) {
        return pending(entry) && findNote(entry) != notes.end();
    })) return;

    const auto rows = db.execSqlSync(std::string("SELECT ") + periodStart + " FROM profiles WHERE id=1");
    if (rows.empty()) return;
    const auto period = rows[0][0].as<std::string>();
    const auto topics = practiceTopics(db, period);
    const auto uncovered = uncoveredTopics(db, period, topics);
    const int target = recommendRating(db);
    const auto candidates = practiceCandidates(db, period, topics, target);
    for (auto &entry : history) {
        if (!pending(entry)) continue;
        const auto note = findNote(entry);
        if (note == notes.end()) continue;
        auto &preview = entry["preview"];
        if (const auto match = practice::findFocusMatch(candidates, target, uncovered, {*note})) {
            const auto &candidate = candidates[match->candidate];
            preview["contest"] = Json::Int64(candidate.contest);
            preview["index"] = candidate.index;
            preview["title"] = candidate.title;
            preview["rating"] = candidate.rating;
            preview["matchedSkill"] = match->matchedSkill;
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
                         const std::string &action, const std::string &reflection) {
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
