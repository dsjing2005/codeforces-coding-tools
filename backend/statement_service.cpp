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
    if (code == "parse") return "已收到网页，但未能提取完整的题目描述、输入和输出。";
    if (code == "size") return "题面网页超过 2 MB，未能读取。";
    if (code == "invalid") return "题号格式不支持自动读取。";
    return "Codeforces 未返回题面" + suffix + "。";
}
}  // namespace

JsonValue StatementService::inspect(std::int64_t problem) {
    const auto row = queryJson(db_, R"(
        SELECT coalesce(
            (SELECT jsonb_build_object('state','cached','missingImage',sections->'missingImage',
                                       'incomplete',sections->'incomplete')
             FROM problem_statement_cache WHERE problem_id=$1),
            (SELECT jsonb_build_object('state',CASE WHEN fallback IS NOT NULL AND $2::boolean
                                     AND NOT (p.tags && ARRAY['interactive','communication'])
                                     THEN 'fallback' ELSE 'unavailable' END,'code',reason,'http',http_status,
                                 'checkedAt',extract(epoch FROM attempted_at),
                                 'retryAt',extract(epoch FROM retry_after),'cooling',retry_after>clock_timestamp())
             FROM problem_statement_failures f JOIN problems p ON p.id=f.problem_id WHERE f.problem_id=$1))
    )", problem, mirror_ ? "true" : "false");
    if (row.isNull()) return status("unchecked");
    if (row["state"] == "cached") return status("cached", row);
    auto info = row;
    info["message"] = explain(row["code"].asString(), row["http"].asInt());
    return info;
}

JsonValue StatementService::check(std::int64_t session, int position) {
    const auto rows = db_.execSqlSync(R"(
        SELECT p.id,p.contest_id,p.problem_index FROM practice_items i
        JOIN practice_sessions s ON s.id=i.session_id JOIN problems p ON p.id=i.problem_id
        WHERE s.profile_id=1 AND i.session_id=$1 AND i.position=$2::int
    )", session, position);
    if (rows.empty()) throw ApiError(404, "找不到这道练习题");
    const auto &row = rows[0];
    return load(row["id"].as<std::int64_t>(), row["contest_id"].as<std::int64_t>(),
                row["problem_index"].as<std::string>()).info;
}

StatementResult StatementService::load(std::int64_t problem, std::int64_t contest, const std::string &index) {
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
            promise.set_value(readOrFetch(problem, contest, index));
        } catch (...) {
            promise.set_exception(std::current_exception());
        }
        const std::lock_guard<std::mutex> lock(mutex_);
        pending_.erase(problem);
    }
    return result.get();
}

StatementResult StatementService::readOrFetch(std::int64_t problem, std::int64_t contest, const std::string &index) {
    const auto info = inspect(problem);
    if (info["state"] == "cached")
        return {queryJson(db_, "SELECT sections FROM problem_statement_cache WHERE problem_id=$1", problem), info};
    JsonValue alternate;
    if (info["state"] == "fallback") {
        alternate = queryJson(db_, "SELECT fallback FROM problem_statement_failures WHERE problem_id=$1", problem);
    }
    if (info["cooling"] == true) return {std::move(alternate), info};

    const auto failure = [&](const std::string &code, int http = 0, int seconds = 30) {
        if (mirror_ && alternate.isNull() && code != "invalid") {
            const auto row = db_.execSqlSync(R"(
                SELECT title FROM problems WHERE id=$1 AND NOT (tags && ARRAY['interactive','communication'])
            )", problem);
            if (!row.empty()) {
                const auto title = row[0][0].as<std::string>();
                try {
                    const auto page = mirror_(std::to_string(contest) + index);
                    alternate = parseLuoguStatement(page, contest, index, title);
                } catch (const std::exception &) {
                    LOG_WARN << "Alternate statement unavailable";
                }
            }
        }
        // Never persist challenge pages, response headers or credentials.
        db_.execSqlSync(R"(
            INSERT INTO problem_statement_failures(problem_id,reason,http_status,attempted_at,retry_after,fallback)
            VALUES($1,$2,nullif($3::int,0),now(),now()+make_interval(secs=>$4::int),nullif($5::jsonb,'null'::jsonb))
            ON CONFLICT(problem_id) DO UPDATE SET reason=excluded.reason,http_status=excluded.http_status,
                attempted_at=excluded.attempted_at,retry_after=excluded.retry_after,
                fallback=coalesce(excluded.fallback,problem_statement_failures.fallback)
        )", problem, code, http, seconds, encodeJson(alternate));
        return StatementResult{std::move(alternate), inspect(problem)};
    };
    if (contest <= 0 || index.empty() || index.find_first_not_of(
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789") != std::string::npos)
        return failure("invalid");

    const auto path = "/problemset/problem/" + std::to_string(contest) + "/" + index + "?locale=en";
    const auto [result, response] = fetch_(path);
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
    auto sections = parseProblemStatement(html);
    if (sections.isNull()) return failure("parse", http);
    sections["url"] = "https://codeforces.com" + path;
    db_.execSqlSync(R"(
        WITH cleared AS (DELETE FROM problem_statement_failures WHERE problem_id=$1)
        INSERT INTO problem_statement_cache(problem_id,sections) VALUES($1,$2::jsonb)
        ON CONFLICT(problem_id) DO NOTHING
    )", problem, encodeJson(sections));
    auto fetched = status("fetched", sections);
    return {std::move(sections), std::move(fetched)};
}
