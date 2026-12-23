#include "review_status.h"
#include "practice.h"
#include "review_material.h"
#include "statement_service.h"
#include <drogon/utils/Utilities.h>

namespace review {
namespace {

JsonValue issueHistory(Database &db, std::int64_t problem, std::int64_t originRun) {
    return queryJson(db, R"(
        WITH diagnoses AS MATERIALIZED (
            SELECT * FROM diagnostic_follow_ups WHERE profile_id=1
        )
        SELECT jsonb_build_object(
            'history',coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.origin DESC,x."runId" DESC),'[]'::jsonb),
            'queueReviewAfter',CASE WHEN bool_or(x.schedule='ready') THEN
                (SELECT extract(epoch FROM min(review_after)) FROM diagnoses WHERE schedule='spacing') END
        ) FROM (
            SELECT d.topic,d.issue_key AS "issueKey",p.title AS "problem",p.contest_id AS "contest",
                choice.skill_label AS "skillLabel", variant_skill.label AS "variantSkillLabel",
                choice.choice_source AS "choiceSource",d.run_id=$2 AS origin,
                p.problem_index AS "index",d.session_id::text AS "session",d.position,d.run_id AS "runId",
                coalesce(d.outcome,'unassigned') AS "variantStatus",d.accepted_variants AS "acceptedVariants",
                d.schedule,d.round_accepted AS "roundAccepted",
                CASE WHEN d.schedule='spacing' THEN extract(epoch FROM d.review_after) END AS "reviewAfter",
                choice.choice_source='manual' AS manual,
                CASE WHEN run.model_source IS NOT NULL AND run.model_name IS NOT NULL
                     THEN jsonb_build_object('source',run.model_source,'name',run.model_name) END AS model,
                vp.contest_id AS "variantContest",vp.problem_index AS "variantIndex",vp.title AS "variantTitle"
            FROM diagnoses d
            JOIN practice_review_runs run ON run.id=d.run_id
            JOIN problems p ON p.id=d.problem_id
            JOIN diagnostic_choices choice ON choice.run_id=d.run_id
            LEFT JOIN practice_skills variant_skill ON variant_skill.skill_key=d.variant_skill
            LEFT JOIN problems vp ON vp.id=d.variant_problem_id
            WHERE d.run_id=$2 OR EXISTS (
                SELECT 1 FROM diagnostic_memory own WHERE own.profile_id=d.profile_id AND own.problem_id=$1
                    AND own.topic=d.topic AND (own.skill_key=d.skill_key OR
                        (own.skill_key IS NULL AND d.skill_key IS NULL AND own.issue_key=d.issue_key))
            )
            -- Keep the requested problem in the history even for a frequently seen skill.
            ORDER BY (d.run_id=$2) DESC,(d.problem_id=$1) DESC,d.run_id DESC LIMIT 16
        ) x
    )", problem, originRun);
}

}  // namespace

JsonValue status(Database &db, StatementService &statements, std::int64_t session, int position,
                 const std::string &pendingAttempt) {
    if (!pendingAttempt.empty()) {
        auto progress = queryJson(db, R"(
            SELECT jsonb_build_object('pending',true,'state',state,'attempt',attempt_id::text,
                                      'cloudStarted',cloud_sent_at IS NOT NULL)
            FROM practice_reviews
            WHERE session_id=$1 AND position=$2::integer AND attempt_id::text=$3
              AND state IN ('queued','running')
        )", session, position, pendingAttempt);
        if (!progress.isNull()) return progress;
    }
    const auto item = review::itemContext(db, session, position);
    auto state = queryJson(db, R"(
        SELECT jsonb_build_object('state',r.state,'attempt',r.attempt_id::text,'answers',r.answers,
            'answerStart',r.answer_start,'result',r.result,
            'model',CASE WHEN r.model_source IS NOT NULL AND r.model_name IS NOT NULL
                         THEN jsonb_build_object('source',r.model_source,'name',r.model_name) END,
            'cloudStarted',r.state='running' AND r.cloud_sent_at IS NOT NULL,
            'perception',latest.perception,'stale',coalesce(latest.reflection<>$3::text,false),
            'perceptionModel',CASE WHEN latest.model_source IS NOT NULL AND latest.model_name IS NOT NULL
                THEN jsonb_build_object('source',latest.model_source,'name',latest.model_name) END,
            'focus',CASE WHEN latest.focus_state IS NOT NULL AND latest.reflection=$3::text
                              AND r.state NOT IN ('queued','running') THEN jsonb_build_object(
                'run',latest.id::text,'state',latest.focus_state,'revision',latest.focus_revision,
                'topic',m.topic,'skillLabel',m.skill_label,'source',m.choice_source,
                'assigned',EXISTS(SELECT 1 FROM practice_items x WHERE x.focus_diagnosis_run_id=latest.id)) END,
            'previousDiagnosis',CASE WHEN r.state IN ('failed','cancelled','cloud_unknown')
                AND latest.decision->>'status'='diagnosis' THEN latest.decision END)
        FROM practice_reviews r
        LEFT JOIN LATERAL (
            SELECT id,perception,reflection,decision,focus_state,focus_revision,model_source,model_name
            FROM practice_review_runs s
            WHERE s.session_id=r.session_id AND s.position=r.position ORDER BY id DESC LIMIT 1
        ) latest ON true
        LEFT JOIN diagnostic_choices m ON m.run_id=latest.id
        WHERE r.session_id=$1 AND r.position=$2::integer
    )", session, position, item["reflection"].asString());
    if (state.isNull()) state["state"] = "idle";
    state["reflection"] = item["reflection"];
    state["statement"] = item["statement"];
    state["currentSubmissions"] = currentSubmissions(db, item["problemId"].asInt64());
    state["statementInfo"] = statements.inspect(item["problemId"].asInt64());
    auto history = issueHistory(db, item["problemId"].asInt64(), item["originRun"].asInt64());
    state["history"] = std::move(history["history"]);
    state["queueReviewAfter"] = history["queueReviewAfter"];
    addPracticePreviews(db, state["history"]);
    return state;
}

JsonValue reviewSource(Database &db, std::int64_t session, int position, std::int64_t submission) {
    // Only expose full versions used by this item's reviews. Rejudging a
    // submission later must not change which source a historical quote opens.
    const auto rows = db.execSqlSync(R"(
        SELECT replace(encode(code.source_bytes,'base64'),chr(10),'')
        FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id AND s.profile_id=1
        JOIN submissions x ON x.problem_id=i.problem_id AND x.profile_id=s.profile_id
        JOIN submission_sources code ON code.cf_submission_id=x.cf_submission_id
        WHERE i.session_id=$1 AND i.position=$2::integer AND x.cf_submission_id=$3
          AND EXISTS (
            SELECT 1 FROM practice_review_runs r
            WHERE r.session_id=i.session_id AND r.position=i.position
              AND (r.perception#>>'{truth,submissions,timeline,0,id}'=x.cf_submission_id::text
                OR r.perception#>>'{truth,submissions,firstAccepted}'=x.cf_submission_id::text)
              AND r.perception#>'{truth,submissions,timeline}' @>
                jsonb_build_array(jsonb_build_object('id',x.cf_submission_id::text,'hasSource',true))
          )
    )", session, position, submission);
    const auto source = rows.empty() ? std::string() : drogon::utils::base64Decode(rows[0][0].as<std::string>());
    if (source.empty() || source.find('\0') != std::string::npos) {
        throw ApiError(404, "未找到本题复盘使用的该版本源码");
    }
    JsonValue result(Json::objectValue);
    result["source"] = source;
    return result;
}

}  // namespace review
