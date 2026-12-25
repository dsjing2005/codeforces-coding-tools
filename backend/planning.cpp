#include "planning.h"
#include "practice.h"
#include "reflection.h"
#include <algorithm>
#include <map>

namespace planning {
namespace {

const char *periodStart = R"(
    coverage_anchor + (((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date
                        - coverage_anchor) / 14) * 14
)";

const char *currentRating = R"(
    COALESCE((SELECT rating FROM profiles WHERE id=1),
             (SELECT new_rating FROM rating_changes WHERE profile_id=1
              ORDER BY updated_at DESC, contest_id DESC LIMIT 1), 800)
)";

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
        WITH unresolved AS (
            -- Do not let a later AC look like a first-try solve, or a pending
            -- verdict dilute the sample. Post-AC submissions cannot change it.
            SELECT DISTINCT x.problem_id FROM resolved_submissions x
            WHERE x.profile_id=1 AND (x.verdict IS NULL OR x.verdict='TESTING')
              AND NOT EXISTS (
                  SELECT 1 FROM resolved_submissions a WHERE a.profile_id=x.profile_id
                    AND a.problem_id=x.problem_id AND a.verdict='OK'
                    AND (a.submitted_at,a.cf_submission_id)<(x.submitted_at,x.cf_submission_id)
              )
        ), events AS (
            SELECT problem_id,submitted_at AS activity,verdict FROM resolved_submissions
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
              AND NOT EXISTS (SELECT 1 FROM unresolved u WHERE u.problem_id=p.id)
            GROUP BY p.id
            ORDER BY activity DESC,p.id LIMIT 12
        ), results AS (
            -- Multiple valid solutions do not identify which skill caused a failure.
            SELECT r.id,r.activity,coalesce(k.topic,practice_primary_topic(p.tags,m.topics)) AS topic,
                   coalesce(k.skill_key,'') AS skill,
                   CASE WHEN r.accepted AND (
                       SELECT x.verdict FROM resolved_submissions x
                       WHERE x.profile_id=1 AND x.problem_id=r.id AND x.verdict NOT IN ('TESTING','SKIPPED')
                       ORDER BY x.submitted_at,x.cf_submission_id LIMIT 1
                   )='OK' THEN 'easy'
                   WHEN NOT coalesce(r.accepted,false) AND (r.skipped OR r.attempts>=3) THEN 'blocked'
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

std::vector<practice::Suggestion> readSuggestions(const JsonValue &stored) {
    std::vector<practice::Suggestion> result;
    for (const auto &entry : stored) {
        if (entry.isObject() && entry["problemId"].isInt64() &&
            entry["reason"].isString() && entry["task"].isString()) {
            result.push_back({entry["problemId"].asInt64(), entry["reason"].asString(), entry["task"].asString()});
        }
    }
    return result;
}

void addDiagnoses(Database &db, practice::FocusQueue &queue) {
    const auto diagnoses = db.execSqlSync(R"(
        SELECT d.session_id,d.position,d.problem_id,d.topic,d.run_id,d.schedule,coalesce(d.skill_key,'') AS skill,
               (coalesce(k.exact_match_only,false) OR
                  (r.focus_state IS NOT DISTINCT FROM 'confirmed' AND d.skill_key IS NOT NULL)) AS exact_only,
               d.previous_variants,CASE WHEN r.automatic_focus
                    THEN jsonb_build_array(r.decision->'variant',r.decision->'alternateVariant') END AS variant,
               CASE WHEN d.feedback_outcome IN ('accepted','blocked','skipped') THEN d.feedback_session END AS feedback_session,
               d.feedback_position,p.contest_id,p.problem_index,
               d.feedback_rating,d.feedback_attempts,d.feedback_outcome,d.feedback_pending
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
        if (!row["variant"].isNull())
            note.suggestions = readSuggestions(decodeJson(row["variant"].as<std::string>()));
        if (!row["feedback_session"].isNull()) {
            note.feedback = practice::Feedback{row["feedback_session"].as<std::int64_t>(),
                row["feedback_position"].as<int>(), row["contest_id"].as<std::int64_t>(),
                row["problem_index"].as<std::string>(), row["feedback_rating"].as<int>(),
                row["feedback_attempts"].as<int>(), row["feedback_outcome"].as<std::string>(),
                row["feedback_pending"].as<int>()};
        }
        queue.notes.push_back(std::move(note));
    }
}

struct Schedule {
    practice::FocusQueue queue;
    // Only the latest blocked assignment for each skill can carry its cap into a new diagnosis.
    std::map<std::string, practice::Feedback> support;
};

Schedule scheduledQueue(Database &db) {
    Schedule schedule;
    auto &queue = schedule.queue;
    addDiagnoses(db, queue);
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
                    SELECT 1 FROM resolved_submissions x JOIN problems solved ON solved.id=x.problem_id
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
        if (feedback.needsSupport()) schedule.support.emplace(skill, feedback);
        if (queue.reservedSkills.count(skill)) continue;
        // Unowned notes and automatic reinforcement can get one no-harder retry.
        if (!row["focus_diagnosis_run_id"].isNull() || feedback.outcome == "accepted") continue;
        queue.reservedSkills.insert(skill);
        queue.reservedProblems.insert(row["problem_id"].as<std::int64_t>());
        if (!row["retry"].as<bool>()) continue;
        queue.notes.push_back({feedback.session, feedback.position, row["problem_id"].as<std::int64_t>(),
                              row["topic"].as<std::string>(), 0, skill, true, feedback});
    }
    for (auto &note : queue.notes) {
        if (!note.diagnosisRun || !note.exactMatchOnly || note.feedback) continue;
        const auto it = schedule.support.find(note.skill);
        if (it != schedule.support.end() && it->second.session == note.session &&
            it->second.position == note.position) note.feedback = it->second;
    }
    return schedule;
}

practice::FocusQueue focusQueue(Database &db) {
    auto queue = scheduledQueue(db).queue;
    const auto rows = db.execSqlSync(R"(
        SELECT i.session_id,i.position,i.problem_id,i.reflection
        FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id
        LEFT JOIN practice_reviews c ON c.session_id=i.session_id AND c.position=i.position
        WHERE s.profile_id=1 AND i.reflection_used_at IS NULL
          AND i.reflection_updated_at>=CURRENT_TIMESTAMP-INTERVAL '14 days'
          AND (c.state IS NULL OR (
              c.state NOT IN ('queued','running') AND i.reflection_updated_at>c.updated_at
              AND i.reflection IS DISTINCT FROM (
                  SELECT r.reflection FROM practice_review_runs r
                  WHERE r.session_id=i.session_id AND r.position=i.position ORDER BY r.id DESC LIMIT 1
              )
          ))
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
    return queryJson(db, R"(
        SELECT to_jsonb(coalesce((SELECT target_tags FROM coverage_periods
                                  WHERE profile_id=1 AND starts_on=$1::date),practice_topics()))
    )", period);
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
        WITH catalog AS MATERIALIZED (
            SELECT p.*,marked.skills,marked.topics
            FROM practice_pool(1,$1::date,practice_topics(),$2::int,$3::int) p
            LEFT JOIN problem_skill_summary marked USING (contest_id,problem_index)
        )
        SELECT p.id,p.contest_id,p.problem_index,p.title,p.rating,to_jsonb(p.tags) AS tags,
               p.tried,p.repeated,p.last_recommended AS last,
               hashtext($1::date::text || '/' || p.contest_id || '/' || p.problem_index) AS rotation,
               coalesce(p.skills,'[]'::jsonb) AS skills,
               coalesce(practice_primary_topic(p.tags,p.topics),'') AS coverage_topic
        FROM catalog p
    )", period, target - practice::maxRatingWindow, target + practice::maxRatingWindow);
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

std::string currentPeriod(Database &db) {
    const auto rows = db.execSqlSync(std::string("SELECT ") + periodStart + " FROM profiles WHERE id=1");
    if (rows.empty()) throw ApiError(409, "请先绑定 Codeforces handle");
    return rows[0][0].as<std::string>();
}

Inputs load(Database &db, const std::string &period) {
    auto plan = practicePlan(db, period);
    auto candidates = practiceCandidates(db, period, plan.target);
    return {std::move(plan), periodCoverage(db, period), focusQueue(db), std::move(candidates)};
}

// A bounded sample for comparing exercises, independent of the diagnostic
// vocabulary. Never restrict a diagnosis to skills with available exercises.
JsonValue reviewOptions(Database &db, std::int64_t problem, std::int64_t session, int position,
                        const JsonValue &skills, const JsonValue &topics) {
    const auto period = currentPeriod(db);
    const auto target = practicePlan(db, period).target;
    const auto schedule = scheduledQueue(db);
    std::string supportSkill;
    int aim = target, ceiling = target + practice::standardWindow;
    for (const auto &[skill, feedback] : schedule.support) {
        if (feedback.session != session || feedback.position != position) continue;
        supportSkill = skill;
        aim = feedback.aim(target);
        ceiling = feedback.rating;
        break;
    }
    JsonValue reserved(Json::arrayValue);
    for (auto id : schedule.queue.reservedProblems) reserved.append(Json::Int64(id));
    return queryJson(db, R"(
        WITH eligible AS (
            SELECT p.id,m.skill_key,m.rationale,m.practice_requirement,m.common_mistake,
                   abs(p.rating-CASE WHEN m.skill_key=$8 THEN $9::int ELSE $2::int END) AS distance,
                   CASE WHEN $3::jsonb ? m.skill_key THEN 0 ELSE 1 END AS priority
            FROM problem_skills m JOIN practice_skills k USING (skill_key)
            JOIN practice_pool(1,$5::date,practice_topics(),
                               $2::int-$11::int,$2::int+$11::int) p USING (contest_id,problem_index)
            WHERE ($3::jsonb ? m.skill_key OR $4::jsonb ? k.topic)
              AND CASE WHEN m.skill_key=$8 THEN p.rating<=$10::int
                       ELSE abs(p.rating-$2::int)<=$6::int END
              AND p.id<>$1 AND NOT p.tried AND NOT p.repeated
              AND NOT (p.tags && ARRAY['interactive','communication'])
              AND coalesce(m.practice_requirement,m.rationale) IS NOT NULL
              AND p.id NOT IN (SELECT value::bigint FROM jsonb_array_elements_text($7::jsonb))
        ), pool AS (
            SELECT *,row_number() OVER (PARTITION BY skill_key ORDER BY distance,id) AS n FROM eligible
        ), shortlist AS (
            SELECT * FROM pool WHERE n<=4 ORDER BY priority,n,distance,skill_key LIMIT 24
        )
        SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
            'problemId',id,'skillKey',skill_key,'rationale',rationale,
            'requirement',practice_requirement,'mistake',common_mistake))
            ORDER BY priority,n,distance,skill_key),'[]'::jsonb) FROM shortlist
    )", problem, target, encodeJson(skills), encodeJson(topics), period, practice::standardWindow,
        encodeJson(reserved), supportSkill, aim, ceiling,
        supportSkill.empty() ? practice::standardWindow : practice::maxRatingWindow);
}

}  // namespace planning

JsonValue practiceCoverage(Database &db) {
    using namespace planning;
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
            FROM target t CROSS JOIN LATERAL practice_pool(1,t.start,t.tags,
                t.difficulty-$4::int,t.difficulty+$4::int) p
            LEFT JOIN problem_skill_summary m USING (contest_id,problem_index)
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
