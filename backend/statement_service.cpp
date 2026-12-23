#include "statement_service.h"
#include "problem_statement.h"

namespace {
JsonValue status(const std::string &state, const JsonValue &sections = {}) {
    JsonValue info;
    info["state"] = state;
    for (const auto *flag : {"missingImage", "incomplete"})
        if (sections[flag] == true) info[flag] = true;
    return info;
}

std::string explain(const std::string &code, int http) {
    const auto suffix = http ? "（HTTP " + std::to_string(http) + "）" : std::string{};
    if (code == "challenge") return "Codeforces 返回了浏览器验证页" + suffix + "，未取得题面正文。";
    if (code == "denied") return "Codeforces 拒绝了网页请求" + suffix + "。";
    if (code == "rate_limit") return "Codeforces 限制了请求频率" + suffix + "。";
    if (code == "timeout") return "读取 Codeforces 题面超时。";
    if (code == "network") return "无法连接 Codeforces 题面网页。";
    if (code == "parse") return "已收到网页，但未能核对题目标题或提取完整的题面。";
    if (code == "size") return "题面网页超过 2 MB，未能读取。";
    if (code == "invalid") return "题号格式不支持自动读取。";
    return "Codeforces 未返回题面" + suffix + "。";
}
}  // namespace

// Read identity, eligibility, status and (only for actual consumers) text from
// the same database snapshot. A disabled source must never leak into a prompt.
StatementService::Snapshot StatementService::snapshot(std::int64_t problem, bool withText) {
    JsonValue enabled(Json::arrayValue);
    for (const auto &mirror : mirrors_) enabled.append(mirror.source);
    auto row = queryJson(db_, R"(
        SELECT jsonb_build_object(
            'contest',p.contest_id,'index',p.problem_index,'title',p.title,
            'allowed',eligibility.allowed,'issues',f.mirror_issues,
            'sections',CASE WHEN $3::boolean THEN coalesce(c.sections,
                CASE WHEN eligibility.usable THEN f.fallback END) END,
            'info',CASE WHEN c.problem_id IS NOT NULL THEN
                jsonb_build_object('state','cached','missingImage',c.sections->'missingImage',
                                   'incomplete',c.sections->'incomplete')
            WHEN f.problem_id IS NOT NULL THEN
                jsonb_strip_nulls(jsonb_build_object(
                    'state',CASE WHEN eligibility.usable THEN 'fallback' ELSE 'unavailable' END,
                    'source',CASE WHEN eligibility.usable THEN f.fallback->>'source' END,
                    'code',f.reason,'http',f.http_status,'checkedAt',extract(epoch FROM f.attempted_at),
                    'retryAt',extract(epoch FROM f.retry_after),'cooling',f.retry_after>clock_timestamp()))
            END)
        FROM problems p
        LEFT JOIN problem_statement_cache c ON c.problem_id=p.id AND c.catalog_title=p.title
        LEFT JOIN problem_statement_failures f ON f.problem_id=p.id AND f.catalog_title=p.title
        CROSS JOIN LATERAL (
            SELECT NOT (p.tags && ARRAY['interactive','communication']) AS allowed
        ) policy
        CROSS JOIN LATERAL (
            SELECT policy.allowed, policy.allowed AND ($2::jsonb ? (f.fallback->>'source')) AS usable
        ) eligibility
        WHERE p.id=$1
    )", problem, encodeJson(enabled), withText ? "true" : "false");
    if (row.isNull()) throw ApiError(404, "找不到这道题");
    const bool allowed = row["allowed"].asBool();
    auto &info = row["info"];
    if (info.isNull()) {
        info = status("unchecked");
        info["mirrors"] = allowed ? enabled : JsonValue(Json::arrayValue);
    } else if (info["state"] == "cached") {
        info = status("cached", info);
    } else {
        std::string message = explain(info["code"].asString(), info.get("http", 0).asInt());
        if (!allowed) message += "交互或通信题不使用备用题面。";
        else if (mirrors_.empty()) message += "备用来源已关闭。";
        else if (row["issues"].isObject()) {
            for (const auto &mirror : mirrors_)
                message += mirrorIssueMessage(mirror.source, row["issues"][mirror.source]);
        }
        info["message"] = message;
    }
    return {row["contest"].asInt64(), row["index"].asString(), row["title"].asString(), allowed,
            {std::move(row["sections"]), std::move(info)}};
}

JsonValue StatementService::inspect(std::int64_t problem) {
    return snapshot(problem, false).result.info;
}

JsonValue StatementService::check(std::int64_t session, int position) {
    const auto rows = db_.execSqlSync(R"(
        SELECT i.problem_id FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id
        WHERE s.profile_id=1 AND i.session_id=$1 AND i.position=$2::int
    )", session, position);
    if (rows.empty()) throw ApiError(404, "找不到这道练习题");
    return load(rows[0][0].as<std::int64_t>()).info;
}

StatementResult StatementService::load(std::int64_t problem) {
    std::promise<StatementResult> promise;
    std::shared_future<StatementResult> result;
    bool owner;
    {
        const std::lock_guard<std::mutex> lock(mutex_);
        auto entry = pending_.try_emplace(problem, promise.get_future().share());
        owner = entry.second;
        result = entry.first->second;
    }
    if (owner) {
        try {
            promise.set_value(readOrFetch(problem));
        } catch (...) {
            promise.set_exception(std::current_exception());
        }
        const std::lock_guard<std::mutex> lock(mutex_);
        pending_.erase(problem);
    }
    return result.get();
}

StatementResult StatementService::readOrFetch(std::int64_t problem) {
    auto [contest, index, title, allowed, previous] = snapshot(problem, true);
    if (previous.info["state"] == "cached" || previous.info["cooling"] == true) return previous;

    const auto failure = [&](const std::string &code, int http = 0, int seconds = 30) {
        MirrorSelection selected;
        if (allowed && code != "invalid")
            selected = selectStatementMirror(mirrors_, contest, index, title, previous.sections);
        db_.execSqlSync(R"(
            INSERT INTO problem_statement_failures AS old
                (problem_id,reason,http_status,attempted_at,retry_after,fallback,catalog_title,mirror_issues)
            SELECT id,$2,nullif($3::int,0),now(),now()+make_interval(secs=>$4::int),
                   nullif($5::jsonb,'null'::jsonb),title,$7::jsonb
            FROM problems WHERE id=$1 AND title=$6
            ON CONFLICT(problem_id) DO UPDATE SET reason=excluded.reason,http_status=excluded.http_status,
                attempted_at=excluded.attempted_at,retry_after=excluded.retry_after,
                catalog_title=excluded.catalog_title,mirror_issues=excluded.mirror_issues,
                fallback=coalesce(excluded.fallback, CASE WHEN old.catalog_title=excluded.catalog_title THEN old.fallback END)
        )", problem, code, http, seconds, encodeJson(selected.sections), title, encodeJson(selected.issues));
        // Catalog sync may have changed the title or interaction tags during I/O.
        auto current = snapshot(problem, true);
        if (current.title != title) throw ApiError(409, "题库信息已更新，请重新检查题面");
        return std::move(current.result);
    };
    if (contest <= 0 || index.empty() || index.find_first_not_of(
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789") != std::string::npos)
        return failure("invalid");

    const auto path = "/problemset/problem/" + std::to_string(contest) + "/" + index + "?locale=en";
    std::pair<drogon::ReqResult, drogon::HttpResponsePtr> page;
    try {
        page = fetch_(path);
    } catch (const std::exception &) {
        return failure("network");
    }
    const auto &[result, response] = page;
    if (result == drogon::ReqResult::Timeout) return failure("timeout");
    if (result != drogon::ReqResult::Ok || !response) return failure("network");
    const auto http = static_cast<int>(response->statusCode());
    if (http == 429) return failure("rate_limit", http, 120);
    const auto html = response->body();
    if (html.size() > 2 * 1024 * 1024) return failure("size", http);
    if (response->getHeader("cf-mitigated") == "challenge" ||
        (html.find("problem-statement") == std::string_view::npos &&
         (html.find("/cdn-cgi/challenge-platform/") != std::string_view::npos ||
          html.find("<title>Just a moment...") != std::string_view::npos)))
        return failure("challenge", http, 120);
    if (http == 403) return failure("denied", http, 120);
    if (http != 200) return failure("http", http);
    auto sections = parseProblemStatement(html, index + ". " + title);
    if (sections.isNull()) return failure("parse", http);
    sections["url"] = "https://codeforces.com" + path;
    const auto saved = db_.execSqlSync(R"(
        WITH current_problem AS (SELECT id,title FROM problems WHERE id=$1 AND title=$3),
        cleared AS (DELETE FROM problem_statement_failures WHERE problem_id IN (SELECT id FROM current_problem))
        INSERT INTO problem_statement_cache(problem_id,sections,catalog_title)
        SELECT id,$2::jsonb,title FROM current_problem
        ON CONFLICT(problem_id) DO UPDATE SET sections=excluded.sections,catalog_title=excluded.catalog_title
        RETURNING problem_id
    )", problem, encodeJson(sections), title);
    if (saved.empty()) throw ApiError(409, "题库信息已更新，请重新检查题面");
    auto fetched = status("fetched", sections);
    return {std::move(sections), std::move(fetched)};
}
