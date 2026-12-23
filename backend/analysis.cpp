#include "analysis.h"
#include "credential_protection.h"
#include "review_status.h"
#include "practice_progress.h"
#include "review_material.h"
#include "statement_service.h"

#include <regex>
#include <drogon/utils/Utilities.h>

namespace {

constexpr auto deepSeekCredentialError = "本机凭据加解密失败，请重新绑定 DeepSeek API Key";
constexpr auto cloudInterrupted = "上次云端调用中断，结果未知。如选择云端重试，可能再次产生费用。";
constexpr auto cloudCancelled = "DeepSeek 已解绑，本次任务未发送。可改用本地 Qwen 重试。";

void lockReviewModelSettings(Database &tx) {
    // The model setting is available even before a Codeforces profile is bound.
    tx.execSqlSync("SELECT pg_advisory_xact_lock(1146308178,1)");
}

void cancelUnsentCloudTasks(Database &tx, const std::string &reason) {
    tx.execSqlSync(R"(
        UPDATE practice_assist_runs SET state='cancelled',finished_at=clock_timestamp(),error=$2
        WHERE model=$1 AND cloud_sent_at IS NULL AND state IN ('queued','running')
    )", deepSeekReviewModel, reason);
    tx.execSqlSync(R"(
        UPDATE practice_reviews SET state='cancelled',pending_statement=NULL,updated_at=clock_timestamp(),
            result=jsonb_build_object('summary',$1::text)
        WHERE model_source='deepseek' AND cloud_sent_at IS NULL AND state IN ('queued','running')
    )", reason);
}

}  // namespace

AnalysisRunner::AnalysisRunner(Database &db, StatementService &statements, trantor::EventLoop *loop, int modelPort)
    : db_(db), statements_(statements),
      localModel_(loop, modelPort), cloudModel_(loop) {}

trantor::ConcurrentTaskQueue &AnalysisRunner::workerFor(bool cloud) {
    return cloud ? cloudWorker_ : localWorker_;
}

void AnalysisRunner::checkQueueCapacity(Database &tx, bool assist) {
    // Callers hold the profile lock. Cancelled jobs release their slots immediately,
    // even while the single-threaded workers are still busy with earlier requests.
    const auto counts = tx.execSqlSync(R"(
        SELECT (SELECT count(*) FROM practice_reviews WHERE state='queued') +
               count(*) FILTER (WHERE state='queued') AS waiting, count(*) AS assists
        FROM practice_assist_runs WHERE state IN ('queued','running')
    )");
    if (counts[0]["waiting"].as<int>() >= (assist ? 6 : 8) ||
        (assist && counts[0]["assists"].as<int>() >= 3)) {
        throw ApiError(429, "模型队列繁忙，请稍后重试");
    }
    // Bound memory for callbacks awaiting a no-op claim after repeated cancellations.
    if (localWorker_.getTaskCount() + cloudWorker_.getTaskCount() >= 64) {
        throw ApiError(429, "待清理的任务过多，请稍后重试");
    }
}

void AnalysisRunner::enqueueReview(bool cloud, std::int64_t session, int position, std::int64_t attempt) {
    workerFor(cloud).runTaskInQueue([this, session, position, attempt] { analyze(session, position, attempt); });
}

bool AnalysisRunner::selectCloudModel(Database &tx) {
    lockReviewModelSettings(tx);
    return !tx.execSqlSync("SELECT id FROM deepseek_authorization WHERE id=1").empty();
}

void AnalysisRunner::bindDeepSeek(const std::string &key) {
    static const std::regex token("[A-Za-z0-9_-]{1,256}");
    if (!std::regex_match(key, token)) {
        throw ApiError(400, "请输入有效的 DeepSeek API Key");
    }
    cloudModel_.checkKey(key, deepSeekReviewModel);
    const auto encrypted = drogon::utils::base64Encode(protectCredential(key, true, deepSeekCredentialError));
    transact(db_, [&](Database &tx) {
        lockReviewModelSettings(tx);
        tx.execSqlSync(R"(
            INSERT INTO deepseek_authorization(id,encrypted_key) VALUES(1,$1)
            ON CONFLICT (id) DO UPDATE SET encrypted_key=excluded.encrypted_key
        )", encrypted);
        cancelUnsentCloudTasks(tx, "DeepSeek 绑定已更新，本次任务未发送。请按当前设置重试。");
        return true;
    });
}

void AnalysisRunner::unbindDeepSeek() {
    transact(db_, [](Database &tx) {
        lockReviewModelSettings(tx);
        tx.execSqlSync("DELETE FROM deepseek_authorization WHERE id=1");
        cancelUnsentCloudTasks(tx, cloudCancelled);
        return true;
    });
}

std::string AnalysisRunner::beginAssistDispatch(std::int64_t run) {
    return transact(db_, [&](Database &tx) -> std::string {
        lockReviewModelSettings(tx);
        const auto marked = tx.execSqlSync(R"(
            UPDATE practice_assist_runs SET cloud_sent_at=clock_timestamp()
            WHERE id=$1 AND model=$2 AND state='running' AND cloud_sent_at IS NULL
            RETURNING (SELECT encrypted_key FROM deepseek_authorization WHERE id=1)
        )", run, deepSeekReviewModel);
        if (marked.empty()) return {};
        if (marked[0][0].isNull()) throw ApiError(409, cloudCancelled);
        const auto encrypted = drogon::utils::base64Decode(marked[0][0].as<std::string>());
        return protectCredential(encrypted, false, deepSeekCredentialError);
    });
}

std::string AnalysisRunner::beginCloudDispatch(std::int64_t session, int position, std::int64_t attempt) {
    return transact(db_, [&](Database &tx) -> std::string {
        lockReviewModelSettings(tx);
        const auto authorization = tx.execSqlSync("SELECT encrypted_key FROM deepseek_authorization WHERE id=1");
        if (authorization.empty()) {
            tx.execSqlSync(R"(
                UPDATE practice_reviews SET state='cancelled',pending_statement=NULL,updated_at=clock_timestamp(),
                    result=jsonb_build_object('summary',$4::text)
                WHERE session_id=$1 AND position=$2::integer AND attempt_id=$3 AND state='running'
                  AND model_source='deepseek' AND cloud_sent_at IS NULL
            )", session, position, attempt, cloudCancelled);
            return {};
        }
        // Commit the send boundary before the provider can receive any review material.
        const auto marked = tx.execSqlSync(R"(
            UPDATE practice_reviews SET cloud_sent_at=clock_timestamp(),updated_at=clock_timestamp()
            WHERE session_id=$1 AND position=$2::integer AND attempt_id=$3 AND state='running'
              AND model_source='deepseek' AND cloud_sent_at IS NULL RETURNING position
        )", session, position, attempt);
        if (marked.empty()) return {};
        const auto encrypted = drogon::utils::base64Decode(authorization[0][0].as<std::string>());
        return protectCredential(encrypted, false, deepSeekCredentialError);
    });
}

JsonValue AnalysisRunner::cancel(std::int64_t session, int position, std::int64_t attempt) {
    // The row update races atomically with claiming local work or committing a cloud send.
    const auto cancelled = db_.execSqlSync(R"(
        UPDATE practice_reviews SET state='cancelled',pending_statement=NULL,updated_at=clock_timestamp(),
            result=jsonb_build_object('summary','已取消复盘，想法和已提交的回答仍保留。')
        WHERE session_id=$1 AND position=$2::integer AND attempt_id=$3 AND cloud_sent_at IS NULL
          AND (state='queued' OR (state='running' AND model_source='deepseek'))
        RETURNING position
    )", session, position, attempt);
    if (cancelled.empty()) throw ApiError(409, "任务已开始生成或状态已更新，无法取消。");
    return review::status(db_, statements_, session, position);
}

JsonValue AnalysisRunner::dismissFocus(std::int64_t session, int position, std::int64_t run, int revision) {
    transact(db_, [&](Database &tx) {
        tx.execSqlSync("SELECT id FROM profiles WHERE id=1 FOR UPDATE");
        const auto changed = tx.execSqlSync(R"(
            UPDATE practice_review_runs r SET focus_state='dismissed',focus_revision=focus_revision+1
            FROM practice_reviews c JOIN practice_items i USING(session_id,position)
            WHERE r.session_id=$1 AND r.position=$2::integer AND r.id=$3 AND r.focus_revision=$4
              AND c.session_id=r.session_id AND c.position=r.position
              AND r.focus_state='confirmed' AND r.reflection=i.reflection
              AND c.state NOT IN ('queued','running')
              AND NOT EXISTS (SELECT 1 FROM practice_review_runs n
                  WHERE n.session_id=r.session_id AND n.position=r.position AND n.id>r.id)
            RETURNING r.id
        )", session, position, run, revision);
        if (changed.empty()) throw ApiError(409, "复盘或补练状态已变化，请刷新后再试。");
        tx.execSqlSync("UPDATE practice_reviews SET updated_at=clock_timestamp() WHERE session_id=$1 AND position=$2::integer",
                       session, position);
        return true;
    });
    return review::status(db_, statements_, session, position);
}

JsonValue AnalysisRunner::request(std::int64_t session, int position, const std::string &action,
                                  const std::string &text, const std::optional<std::string> &reflection,
                                  const JsonValue &expected, const std::optional<std::string> &answerStatement) {
    const bool saveOnly = action == "save";
    const bool localRetry = action == "retryLocal";
    if ((action != "analyze" && action != "answer" && !saveOnly && !localRetry) ||
        (answerStatement && (action != "answer" || !expected["statement"].isString() ||
                             answerStatement->size() > 16000 || answerStatement->find('\0') != std::string::npos)) ||
        (reflection && action != "analyze" && !localRetry) || text.find('\0') != std::string::npos ||
        text.size() > (action == "answer" ? 2800u : 16000u)) {
        throw ApiError(400, "复盘操作无效或文本过长");
    }
    bool cloud = false;
    const auto attempt = transact(db_, [&](Database &tx) -> std::int64_t {
        tx.execSqlSync("SELECT id FROM profiles WHERE id=1 FOR UPDATE");
        cloud = !saveOnly && !localRetry && selectCloudModel(tx);
        const auto item = review::itemContext(tx, session, position);
        const auto prior = queryJson(tx, R"(
            SELECT jsonb_build_object('state',state,'result',result,'attempt',attempt_id::text,'source',model_source)
            FROM practice_reviews WHERE session_id=$1 AND position=$2::integer
        )", session, position);
        const auto state = prior["state"].asString();
        if (state == "queued" || state == "running") throw ApiError(409, "分析已在进行中");
        // Compare under the profile lock, even when another tab submitted the
        // very same text and already received a result before this request arrived.
        if (expected.isMember("attempt") && expected["attempt"] != prior["attempt"])
            throw ApiError(409, "已有更新的复盘任务，本次未提交。请刷新复盘后查看最新结果。");
        if ((expected.isMember("reflection") && expected["reflection"] != item["reflection"]) ||
            (expected.isMember("statement") && expected["statement"] != item["statement"]) ||
            (expected.isMember("question") && expected["question"] != prior["result"]["question"])) {
            throw ApiError(409, "复盘内容已更新，请刷新复盘后核对草稿。");
        }
        if (saveOnly) {
            savePracticeReflection(tx, session, position, text);
            return 0;
        }
        // Dismissing a follow-up changes its revision without creating a new
        // analysis attempt. A stale tab must not silently reactivate it.
        if (expected.isMember("focus")) {
            const auto latest = queryJson(tx, R"(
                SELECT jsonb_build_object('run',id::text,'revision',focus_revision)
                FROM practice_review_runs WHERE session_id=$1 AND position=$2::integer
                ORDER BY id DESC LIMIT 1
            )", session, position);
            if (latest != expected["focus"]) throw ApiError(409, "补练安排已更新，请刷新复盘后再分析。");
        }
        checkQueueCapacity(tx, false);
        if (localRetry && (prior["source"] != "deepseek" ||
                           (state != "cancelled" && state != "cloud_unknown" && state != "failed"))) {
            throw ApiError(409, "当前没有可切回本地重试的复盘任务");
        }
        const std::string source = cloud ? "deepseek" : "local";
        const std::string model = cloud ? deepSeekReviewModel : localReviewModel;
        if (expected.isMember("model") && expected["model"] != model) {
            throw ApiError(409, "模型设置已变化，请核对当前模型后重试。");
        }
        // The editor is shared by problem, but each attempt owns the text it will send.
        const auto statement = action == "answer" ? answerStatement.value_or(item["statement"].asString()) : text;
        if (item["statement"].asString() != statement) {
            tx.execSqlSync(R"(
                INSERT INTO problem_statements(problem_id,statement) VALUES($1,$2)
                ON CONFLICT(problem_id) DO UPDATE SET statement=excluded.statement
            )", item["problemId"].asInt64(), statement);
        }
        if (action == "answer") {
            if (state != "question" || text.find_first_not_of(" \t\r\n") == std::string::npos) {
                throw ApiError(409, "当前没有待回答的问题，或答案为空");
            }
            const auto basis = tx.execSqlSync(R"(
                SELECT reflection FROM practice_review_runs
                WHERE session_id=$1 AND position=$2::integer ORDER BY id DESC LIMIT 1
            )", session, position);
            if (basis.empty() || basis[0][0].as<std::string>() != item["reflection"].asString())
                throw ApiError(409, "追问所依据的想法已修改，请先重新分析。");
            return tx.execSqlSync(R"(
                UPDATE practice_reviews SET state='queued',updated_at=clock_timestamp(),
                    answers=answers || jsonb_build_array(jsonb_build_object('question',result->>'question','answer',$3::text)),
                    model_source=$4,model_name=$5,attempt_id=attempt_id+1,cloud_sent_at=NULL,pending_statement=$6
                WHERE session_id=$1 AND position=$2::integer
                RETURNING attempt_id
            )", session, position, text, source, model, statement)[0][0].as<std::int64_t>();
        }
        if (reflection) savePracticeReflection(tx, session, position, *reflection);
        return tx.execSqlSync(R"(
            INSERT INTO practice_reviews(session_id,position,state,model_source,model_name,attempt_id,pending_statement)
            VALUES($1,$2::integer,'queued',$3,$4,1,$5)
            ON CONFLICT(session_id,position) DO UPDATE SET state='queued',updated_at=clock_timestamp(),
                model_source=excluded.model_source,model_name=excluded.model_name,
                attempt_id=practice_reviews.attempt_id+1,cloud_sent_at=NULL,pending_statement=excluded.pending_statement
            RETURNING attempt_id
        )", session, position, source, model, statement)[0][0].as<std::int64_t>();
    });
    if (!saveOnly) enqueueReview(cloud, session, position, attempt);
    return review::status(db_, statements_, session, position);
}

void AnalysisRunner::recover() {
    // No private drafts are persisted for replay. Do this before accepting new requests.
    db_.execSqlSync(R"(
        UPDATE practice_assist_runs SET state='failed',finished_at=clock_timestamp(),
            error=CASE WHEN cloud_sent_at IS NULL THEN '服务重启，任务已中断，请重试'
                       ELSE $1::text END
        WHERE state IN ('queued','running')
    )", cloudInterrupted);
    // Finish recovery before accepting new work. Only inference runs on the worker threads.
    const auto rows = transact(db_, [](Database &tx) {
        if (!selectCloudModel(tx)) cancelUnsentCloudTasks(tx, cloudCancelled);
        tx.execSqlSync(R"(
            UPDATE practice_reviews SET state='cloud_unknown',pending_statement=NULL,updated_at=clock_timestamp(),
                result=jsonb_build_object('summary',$1::text)
            WHERE model_source='deepseek' AND cloud_sent_at IS NOT NULL AND state IN ('queued','running')
        )", cloudInterrupted);
        return tx.execSqlSync(R"(
            WITH pending AS (
                UPDATE practice_reviews SET state='queued',
                    model_source=CASE WHEN model_name IS NULL OR model_source IS NULL THEN 'local' ELSE model_source END,
                    model_name=CASE WHEN model_name IS NULL OR model_source IS NULL THEN $1 ELSE model_name END
                WHERE state IN ('queued','running') AND cloud_sent_at IS NULL
                RETURNING session_id,position,attempt_id,updated_at,model_source
            )
            SELECT * FROM pending ORDER BY updated_at,session_id,position
        )", localReviewModel);
    });
    for (const auto &row : rows) {
        enqueueReview(row["model_source"].as<std::string>() == "deepseek",
                      row["session_id"].as<std::int64_t>(), row["position"].as<int>(), row["attempt_id"].as<std::int64_t>());
    }
}

void AnalysisRunner::analyze(std::int64_t session, int position, std::int64_t attempt) {
    std::string failure = "暂时无法完成复盘分析，请重试";
    bool confirmedFailure = false;
    try {
        const auto claimed = db_.execSqlSync(R"(
            UPDATE practice_reviews SET state='running',updated_at=clock_timestamp()
            WHERE session_id=$1 AND position=$2::integer AND attempt_id=$3 AND state='queued'
                AND cloud_sent_at IS NULL RETURNING model_source,model_name,pending_statement
        )", session, position, attempt);
        if (claimed.empty()) return;
        const bool cloud = !claimed[0]["model_source"].isNull() && !claimed[0]["model_name"].isNull() &&
            claimed[0]["model_source"].as<std::string>() == "deepseek";
        const std::string source = cloud ? "deepseek" : "local";
        const auto model = claimed[0]["model_name"].isNull() || claimed[0]["model_source"].isNull()
            ? std::string(localReviewModel) : claimed[0]["model_name"].as<std::string>();
        if (claimed[0]["pending_statement"].isNull())
            throw ApiError(409, "未找到本次提交的补充题面记录，请核对后重新分析。");
        auto item = review::itemContext(db_, session, position);
        item["statement"] = claimed[0]["pending_statement"].as<std::string>();
        const auto problem = item["problemId"].asInt64();
        const auto statement = statements_.load(problem, item["contest"].asInt64(), item["index"].asString());
        auto material = review::gather(db_, session, position, item, statement.sections, cloud);
        const auto prompt = review::makePrompt(material);
        const auto response = cloud ? cloudModel_.complete(model, prompt, [&] {
            return beginCloudDispatch(session, position, attempt);
        }) : std::optional<JsonValue>(localModel_.complete(model, prompt));
        if (!response) return;
        // From here on the provider did respond, even if validation or storage fails.
        confirmedFailure = true;
        failure = cloud ? "已收到云端回复，但本地未能处理或保存。重新分析会再次消耗 API 额度。"
                        : "已收到本地模型回复，但未能处理或保存。";
        const auto decision = review::validate(*response, material);
        const auto state = decision["status"].asString();
        const auto summary = encodeJson(decision);
        // Source and retry information are local audit data only.
        material.input["statementInfo"] = statement.info;
        const auto perception = encodeJson(material.input);
        transact(db_, [&](Database &tx) {
            tx.execSqlSync("SELECT id FROM profiles WHERE id=1 FOR UPDATE");
            const auto saved = tx.execSqlSync(R"(
                UPDATE practice_reviews SET state=$4,result=$5::jsonb,updated_at=clock_timestamp(),
                    model_source=$6,model_name=$7,pending_statement=NULL
                WHERE session_id=$1 AND position=$2::integer AND attempt_id=$3 AND state='running'
                RETURNING position
            )", session, position, attempt, state, summary, source, model);
            if (saved.empty()) return false;
            // Only validated decisions for the current note can enter the recommendation queue.
            tx.execSqlSync(R"(
                WITH saved_run AS (
                    INSERT INTO practice_review_runs(session_id,position,reflection,perception,decision,model_source,
                                                     model_name,focus_state,automatic_focus)
                    SELECT $1,$2::integer,$3,$4::jsonb,$5::jsonb,$6,$7,
                           CASE WHEN eligible THEN 'confirmed' END,eligible
                    FROM (
                        SELECT coalesce($5::jsonb->>'status'='diagnosis' AND $5::jsonb->>'topic'<>''
                               AND i.reflection=$3::text,false) AS eligible
                        FROM practice_items i WHERE i.session_id=$1 AND i.position=$2::integer
                    ) checked
                    RETURNING id,decision,automatic_focus
                )
                INSERT INTO diagnostic_memory(run_id,profile_id,problem_id,topic,issue_key,skill_key)
                SELECT id,1,$8,decision->>'topic',decision->>'issueKey',nullif(decision->>'skillKey','')
                FROM saved_run WHERE automatic_focus
            )", session, position, item["reflection"].asString(), perception, summary, source, model, problem);
            return true;
        });
        return;
    } catch (const ApiError &error) {
        failure = error.what();
        confirmedFailure = true;
    } catch (const std::exception &) {
        // A transport failure after dispatch can leave a billable result unknown.
    }
    try {
        db_.execSqlSync(R"(
            UPDATE practice_reviews SET
                pending_statement=NULL,
                state=CASE WHEN cloud_sent_at IS NOT NULL AND NOT $4::boolean THEN 'cloud_unknown' ELSE 'failed' END,
                result=jsonb_build_object('summary',
                    CASE WHEN cloud_sent_at IS NOT NULL AND NOT $4::boolean THEN $5::text ELSE $6::text END),
                updated_at=clock_timestamp()
            WHERE session_id=$1 AND position=$2::integer AND attempt_id=$3 AND state='running'
        )", session, position, attempt, confirmedFailure, cloudInterrupted, failure);
    } catch (const std::exception &) {
        LOG_WARN << "Failed to persist analysis status.";
    }
}
