#include "analysis.h"
#include "assist_protocol.h"
#include "statement_service.h"
#include <openssl/sha.h>
#include <regex>

namespace {
constexpr auto version = "assist-v1";
constexpr int solverTokens = 4096;

std::string digest(const std::string &text) {
    unsigned char bytes[SHA256_DIGEST_LENGTH];
    SHA256(reinterpret_cast<const unsigned char *>(text.data()), text.size(), bytes);
    return drogon::utils::base64Encode(bytes, sizeof(bytes));
}

} // namespace

JsonValue AnalysisRunner::assistStatus(std::int64_t session, int position) {
    auto status = queryJson(db_, R"(
        WITH latest AS (
            SELECT DISTINCT ON (level) * FROM practice_assist_runs
            WHERE session_id=$1 AND position=$2::integer ORDER BY level,id DESC
        )
        SELECT jsonb_build_object('savedStatement',CASE WHEN EXISTS (SELECT 1 FROM latest WHERE state IN ('failed','cancelled'))
                THEN (SELECT statement FROM problem_statements WHERE problem_id=i.problem_id) END,
            'runs',coalesce((
            SELECT jsonb_agg(jsonb_build_object('id',a.id::text,'level',a.level,'role',a.role,
                'state',a.state,'error',a.error,'source',a.source,'model',a.model,'version',a.version,
                'cloudStarted',a.state='running' AND a.cloud_sent_at IS NOT NULL,
                'canCancel',a.cloud_sent_at IS NULL AND (a.state='queued' OR (a.state='running' AND a.model=$4)),
                'fingerprint',a.fingerprint,'params',a.params,'metrics',a.metrics,
                'ms',round(extract(epoch FROM a.finished_at-a.started_at)*1000),
                'result',good.result,'resultSource',good.source,'resultModel',good.model,
                'stale',coalesce(good.id<>a.id OR good.version<>$3,false))
                ORDER BY a.level)
            FROM latest a LEFT JOIN LATERAL (
                SELECT id,result,source,model,version FROM practice_assist_runs r
                WHERE r.session_id=a.session_id AND r.position=a.position AND r.level=a.level AND r.state='done'
                ORDER BY id DESC LIMIT 1
            ) good ON true
        ),'[]'::jsonb))
        FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id
        WHERE i.session_id=$1 AND i.position=$2::integer AND s.profile_id=1
    )",session,position,version,deepSeekReviewModel);
    if (status.isNull()) throw ApiError(404,"找不到这道练习题");
    return status;
}

JsonValue AnalysisRunner::cancelAssist(std::int64_t session, int position, std::int64_t run) {
    // Race the worker's claim or dispatch on this exact row. A stale tab
    // cannot cancel a replacement, even at the same hint level.
    const auto rows = db_.execSqlSync(R"(
        UPDATE practice_assist_runs SET state='cancelled',finished_at=clock_timestamp(),
            error='已取消本次生成，未向模型发送请求。'
        WHERE session_id=$1 AND position=$2::integer AND id=$3 AND cloud_sent_at IS NULL
          AND (state='queued' OR (state='running' AND model=$4))
        RETURNING id
    )", session, position, run, deepSeekReviewModel);
    if (rows.empty()) throw ApiError(409, "任务已开始生成或状态已变化，无法取消。");
    return assistStatus(session, position);
}

JsonValue AnalysisRunner::assist(std::int64_t session, int position, const JsonValue &body) {
    if (!body["level"].isInt() || !assist::validText(body["key"],80) ||
        !std::regex_match(body["key"].asString(),std::regex("[a-zA-Z0-9_-]{8,80}")))
        throw ApiError(400,"无效的层级或请求编号");
    const int level = body["level"].asInt();
    if (level<0 || level>3 || body["role"]!=(level ? "hint" : "solver") ||
        (body.isMember("progress") && (!level || !assist::validText(body["progress"],2400,true))))
        throw ApiError(400,"提示级别、模式或进度无效");
    for (const auto &name : body.getMemberNames())
        if (name!="id" && name!="position" && name!="role" && name!="level" && name!="key" &&
            name!="manual" && name!="progress" && name!="expectedModel" && name!="expectedRun")
            throw ApiError(400,"不支持的请求参数");
    if (!body["expectedRun"].isNull() && !body["expectedRun"].isString())
        throw ApiError(400,"无效的上次任务编号");
    const bool manual = body.isMember("manual");
    if (manual && !body["manual"].isObject()) throw ApiError(400,"手工题面格式错误");
    JsonValue params = decodeJson(R"({"seed":42,"temperature":0,"enable_thinking":false,"context":16384})");
    params["max_tokens"] = level ? 384 : solverTokens;
    params["timeout"] = level ? 60 : 240;
    const auto key = body["key"].asString();
    JsonValue item;
    bool enqueue = false;
    bool cloud = false;
    const auto id = transact(db_, [&](Database &tx) -> std::int64_t {
        tx.execSqlSync("SELECT id FROM profiles WHERE id=1 FOR UPDATE");
        item = queryJson(tx,R"(
            SELECT jsonb_build_object('problem',p.id,'contest',p.contest_id,'idx',p.problem_index,
                'interactive',p.tags && ARRAY['interactive','communication'])
            FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id JOIN problems p ON p.id=i.problem_id
            WHERE i.session_id=$1 AND i.position=$2::integer AND s.profile_id=1
        )",session,position);
        if (item.isNull()) throw ApiError(404,"找不到这道练习题");
        const auto old = tx.execSqlSync(R"(
            SELECT id,level,request_key,state FROM practice_assist_runs
            WHERE session_id=$1 AND position=$2::integer AND
              (request_key=$3 OR level=$4::integer)
            ORDER BY (request_key=$3) DESC,id DESC LIMIT 1
        )",session,position,key,level);
        // Replaying the exact request is harmless even after the run finished.
        if (!old.empty() && old[0]["request_key"].as<std::string>() == key) {
            if (old[0]["level"].as<int>() != level) throw ApiError(409,"请求编号已用于其他层级");
            return old[0]["id"].as<std::int64_t>();
        }
        const auto latest = old.empty() ? JsonValue() : JsonValue(old[0]["id"].as<std::string>());
        if (body.isMember("expectedRun") && body["expectedRun"] != latest)
            throw ApiError(409, "其他页面已经更新了该层级，本次未重复提交。请查看最新进度。");
        if (!old.empty()) {
            const auto state = old[0]["state"].as<std::string>();
            if (state == "queued" || state == "running") throw ApiError(409, "该层级已有任务，请刷新进度");
        }
        checkQueueCapacity(tx, true);
        cloud = selectCloudModel(tx);
        const auto model = cloud ? deepSeekReviewModel : localReviewModel;
        if (body.isMember("expectedModel") && body["expectedModel"]!=model)
            throw ApiError(409,"模型设置已变更，请核对按钮上的模型后重试");
        if (cloud) {
            params.removeMember("seed");
            params.removeMember("context");
            params.removeMember("reasoning_budget");
            params["enable_thinking"] = false;
            params["response_format"] = "json_object";
        }
        enqueue = true;
        return tx.execSqlSync(R"(
            INSERT INTO practice_assist_runs(session_id,position,level,role,request_key,model,version,source,params)
            VALUES($1,$2::integer,$3::integer,$4,$5,$6,$7,$8,$9::jsonb) RETURNING id
        )",session,position,level,level ? "hint":"solver",key,model,version,
            manual ? "manual":"official",encodeJson(params))[0][0].as<std::int64_t>();
    });
    if (enqueue) workerFor(cloud).runTaskInQueue([this,id,item,body,params] { runAssist(id,item,body,params); });
    JsonValue response;
    response["id"] = std::to_string(id);
    return response;
}

void AnalysisRunner::runAssist(std::int64_t run, const JsonValue &item, const JsonValue &input, JsonValue params) {
    JsonValue metrics(Json::objectValue), result;
    std::string error;
    bool dispatched = false;
    try {
        const auto claimed = db_.execSqlSync(R"(
            UPDATE practice_assist_runs SET state='running',started_at=clock_timestamp()
            WHERE id=$1 AND state='queued' RETURNING model
        )",run);
        if (claimed.empty()) return;
        const auto model = claimed[0][0].as<std::string>();
        if (item["interactive"].asBool()) throw ApiError(422,"暂不支持交互题");
        JsonValue sections;
        if (input.isMember("manual")) {
            sections = input["manual"];
        } else {
            auto fetched = statements_.load(item["problem"].asInt64(),item["contest"].asInt64(),item["idx"].asString());
            if (fetched.sections.isNull()) {
                metrics["statementIssue"] = fetched.info;
                throw ApiError(422, fetched.info["message"].asString() + "本次未调用模型。");
            }
            if (fetched.info["state"] == "fallback")
                db_.execSqlSync("UPDATE practice_assist_runs SET source='luogu' WHERE id=$1 AND state='running'",run);
            sections = std::move(fetched.sections);
        }
        const auto level = input["level"].asInt();
        const auto prompt = assist::makePrompt(sections,level,input.get("progress","").asString());
        const auto hash = digest(prompt.instructions+"\n"+prompt.material);
        if (db_.execSqlSync(R"(
            UPDATE practice_assist_runs SET fingerprint=$2 WHERE id=$1 AND state='running' RETURNING id
        )",run,hash).empty()) return;
        JsonValue candidate;
        if (model == deepSeekReviewModel) {
            if (prompt.material.size()>65536) throw ApiError(422,"完整题面超过云端请求的材料预算");
            auto reply = cloudModel_.assist(prompt,params,metrics,[&] {
                auto key = beginAssistDispatch(run);
                dispatched = !key.empty();
                return key;
            });
            if (!reply) return;
            candidate = std::move(*reply);
        } else if (model == localReviewModel) {
            // Conservative UTF-8 bound for the local byte-fallback tokenizer.
            if (prompt.material.size()+prompt.instructions.size()+512+params["max_tokens"].asUInt()>16384)
                throw ApiError(422,"完整材料超出本地上下文预算");
            candidate = localModel_.assist(prompt,params,metrics);
        } else throw ApiError(409,"任务模型不可用，请重新生成");
        assist::validate(candidate,prompt.schema,level);
        candidate.removeMember("missing");
        if (!level) candidate["verification"] = "not_run";
        result = std::move(candidate);
    } catch (const ApiError &e) { error = e.what(); }
      catch (...) { error = dispatched ? "云端调用中断，结果未知。云端重试可能再次产生费用。" : "暂时无法完成任务，请重试"; }
    try {
        db_.execSqlSync(R"(
            UPDATE practice_assist_runs SET state=$2,result=nullif($3::jsonb,'null'::jsonb),
                error=nullif($4,''),metrics=$5::jsonb,finished_at=clock_timestamp()
            WHERE id=$1 AND state='running'
        )",run,error.empty() ? "done":"failed",encodeJson(result),error,encodeJson(metrics));
    } catch (...) { LOG_WARN << "Unable to finalize assist job."; }
}
