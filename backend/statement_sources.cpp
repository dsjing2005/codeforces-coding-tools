#include "statement_sources.h"

MirrorSelection selectStatementMirror(const std::vector<StatementMirror> &mirrors, std::int64_t contest,
                                      const std::string &index, const std::string &title, const JsonValue &cached) {
    MirrorSelection result;
    const auto key = std::to_string(contest) + index;
    for (const auto &mirror : mirrors) {
        if (cached.isObject() && cached["source"] == mirror.source) {
            result.sections = cached;
            break;
        }
        // Store only fixed issue codes, never provider bodies, errors or headers.
        try {
            const auto response = mirror.fetch(key);
            if (response.cooling) result.issues[mirror.source] = "cooling";
            else if (response.http == 404) result.issues[mirror.source] = "missing";
            else if (response.http == 429) result.issues[mirror.source] = "limited";
            else if (response.http == 403) result.issues[mirror.source] = "denied";
            else if (response.http != 200 || response.body.empty()) result.issues[mirror.source] = "unavailable";
            else {
                auto parsed = mirror.parse(response.body, contest, index, title);
                if (parsed.isObject() && parsed["source"] == mirror.source) {
                    result.sections = std::move(parsed);
                    break;
                }
                result.issues[mirror.source] = "invalid";
            }
        } catch (const std::exception &) {
            result.issues[mirror.source] = "unavailable";
        }
    }
    return result;
}

std::string mirrorIssueMessage(const std::string &source, const JsonValue &issue) {
    if (!issue.isString()) return {};
    const std::string name = source == "luogu" ? "洛谷" : "cfdb 快照";
    if (issue == "cooling") return name + "暂时停止重试。";
    if (issue == "missing") return name + "未找到这道题。";
    if (issue == "limited") return name + "请求已限流。";
    if (issue == "denied") return name + "拒绝了访问。";
    if (issue == "invalid") return name + "的题面未通过校验。";
    return name + "暂时无法读取。";
}
