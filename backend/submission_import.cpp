#include "submission_import.h"
#include "cf_handle.h"

#include <algorithm>
#include <cctype>
#include <limits>
#include <set>
#include <drogon/utils/Utilities.h>

namespace submissions {
namespace {

bool ownedBy(const JsonValue &entry, const std::string &owner) {
    if (owner.empty() || !entry["author"].isObject()) return false;
    const auto &members = entry["author"]["members"];
    return members.isArray() && std::any_of(members.begin(), members.end(), [&](const JsonValue &member) {
        if (!member.isObject() || !member["handle"].isString()) return false;
        return sameHandle(member["handle"].asString(), owner);
    });
}

std::string encodedSource(const JsonValue &entry) {
    for (const auto *key : {"sourceCode", "source"}) {
        if (!entry[key].isString()) continue;
        const auto raw = entry[key].asString();
        if (!raw.empty() && raw.find('\0') == std::string::npos)
            return drogon::utils::base64Encode(raw);
    }
    if (!entry["sourceBase64"].isString()) return {};
    auto code = entry["sourceBase64"].asString();
    code.erase(std::remove_if(code.begin(), code.end(), [](unsigned char c) { return std::isspace(c); }), code.end());
    if (code.empty() || code.size() % 4 == 1) return {};
    while (code.size() % 4) code += '=';
    const auto raw = drogon::utils::base64Decode(code);
    // A permissive decoder can return a partial prefix. Never cache that as a complete source.
    if (raw.empty() || raw.find('\0') != std::string::npos || drogon::utils::base64Encode(raw) != code)
        return {};
    return code;
}

JsonValue finishedAt(Json::Int64 head) {
    JsonValue checkpoint(Json::objectValue);
    checkpoint["complete"] = true;
    checkpoint["watermark"] = head;
    return checkpoint;
}

void checkProgress(const Page &page, Json::Int64 lastTail, bool end, bool jump = false) {
    // Consecutive requests always overlap. A legitimate last page may contain
    // only that overlap, but cannot be empty or end above the previous tail.
    if (page.metadata.empty())
        throw std::runtime_error("Codeforces 提交分页意外为空，已保留同步进度，请稍后重试");
    if (!jump && page.newest < lastTail)
        throw std::runtime_error("Codeforces 提交分页之间出现缺口，已保留同步进度，请稍后重试");
    if (lastTail && (page.oldest > lastTail || (!end && page.oldest == lastTail)))
        throw std::runtime_error("Codeforces 提交分页没有前进，已保留同步进度，请稍后重试");
}

// Only jump after the full interval of new and pending verdicts is committed.
// Local ranks are hints. The returned IDs decide which gaps were actually covered.
void repairSources(const std::vector<SourceGap> &gaps, const Page &anchor, int offset, Json::Int64 head,
                   JsonValue checkpoint, const std::string &owner, const ReadPage &read, const SavePage &save) {
    const int count = static_cast<int>(anchor.metadata.size());
    const int overlap = count / 10;
    const auto base = static_cast<Json::Int64>(offset) + count - 1;
    JsonValue repair;
    repair["total"] = Json::UInt64(gaps.size());
    repair["checked"] = 0;
    repair["recovered"] = 0;
    checkpoint["repair"] = repair;
    save(anchor, checkpoint, false);
    auto tail = anchor.oldest;
    std::size_t next = 0, recovered = 0;
    bool sequential = false;
    while (next < gaps.size()) {
        const auto &target = gaps[next];
        const auto adjacent = static_cast<Json::Int64>(offset) + count - overlap;
        if (target.distance > std::numeric_limits<int>::max() || adjacent > std::numeric_limits<int>::max())
            throw std::runtime_error("提交同步分页位置无效");
        const auto estimate = base + target.distance - overlap;
        const bool jump = !sequential && estimate > adjacent && estimate <= std::numeric_limits<int>::max();
        const int from = static_cast<int>(jump ? estimate : adjacent);
        const auto entries = read(from, count);
        if (entries.size() > static_cast<unsigned>(count))
            throw std::runtime_error("Codeforces 返回的提交条数超出请求范围");
        const auto page = parsePage(entries, owner);
        const bool end = entries.size() < static_cast<unsigned>(count);
        if (jump && (page.newest < target.id || page.oldest >= tail)) {
            // The remote list shrank or moved. Discard the speculative page
            // and resume overlapping reads from the last verified page.
            sequential = true;
            continue;
        }
        checkProgress(page, tail, end, jump);
        offset = from;
        tail = page.oldest;
        std::set<Json::Int64> returned;
        for (const auto &source : page.sources) returned.insert(source["id"].asInt64());
        while (next < gaps.size() && gaps[next].id >= tail) {
            recovered += returned.count(gaps[next].id);
            ++next;
        }
        repair["checked"] = Json::UInt64(next);
        repair["recovered"] = Json::UInt64(recovered);
        const bool done = end || next == gaps.size();
        if (done) checkpoint = finishedAt(head);
        checkpoint["repair"] = repair;
        save(page, checkpoint, done);
        if (done) return;
    }
}

}  // namespace

Page parsePage(const JsonValue &entries, const std::string &owner) {
    if (!entries.isArray()) throw std::runtime_error("Codeforces 提交列表格式有误");
    Page page;
    std::set<Json::Int64> ids;
    for (const auto &entry : entries) {
        if (!entry.isObject() || !entry["id"].isInt64() || entry["id"].asInt64() <= 0 ||
            !entry["creationTimeSeconds"].isInt64() || entry["creationTimeSeconds"].asInt64() <= 0 ||
            !entry["programmingLanguage"].isString() || !entry["problem"].isObject() ||
            (!entry["verdict"].isNull() && !entry["verdict"].isString()))
            throw std::runtime_error("Codeforces 提交记录格式有误，本页未导入");
        const auto id = entry["id"].asInt64();
        if (!ids.insert(id).second) throw std::runtime_error("Codeforces 返回重复的提交编号，本页未导入");
        // Select fields explicitly. Source bytes and author information never enter metadata.
        JsonValue record(Json::objectValue);
        for (const auto *key : {"id", "creationTimeSeconds", "programmingLanguage", "verdict"})
            record[key] = entry[key];
        for (const auto *key : {"contestId", "index", "problemsetName"})
            record["problem"][key] = entry["problem"][key];
        page.metadata.append(std::move(record));
        if (!ownedBy(entry, owner)) continue;
        auto code = encodedSource(entry);
        if (!code.empty()) {
            JsonValue source(Json::objectValue);
            source["id"] = entry["id"];
            source["code"] = std::move(code);
            page.sources.append(std::move(source));
        }
    }
    if (!ids.empty()) {
        page.newest = *ids.rbegin();
        page.oldest = *ids.begin();
    }
    return page;
}

void ingest(JsonValue checkpoint, Json::Int64 oldestPending, const std::string &owner,
            const ReadPage &read, const SavePage &save, const FindSourceGaps &findGaps) {
    const int count = owner.empty() ? 500 : 100;
    const int advance = count * 9 / 10;
    const bool incremental = checkpoint.get("complete", false).asBool();
    bool history = !incremental && !checkpoint.get("catchUp", false).asBool();
    int offset = history ? checkpoint.get("offset", 1).asInt() : 1;
    // A saved offset alone cannot prove continuity after the remote list shrinks.
    // Re-read one page for older checkpoints that have no boundary ID.
    const auto resumeTail = history ? checkpoint.get("tail", 0).asInt64() : 0;
    bool resuming = offset > 1;
    if (resuming && !resumeTail) offset = std::max(1, offset - advance);
    Json::Int64 head = 0, lastTail = 0;
    for (;;) {
        if (offset < 1 || offset > std::numeric_limits<int>::max() - advance)
            throw std::runtime_error("提交同步分页位置无效");
        const auto entries = read(offset, count);
        if (entries.size() > static_cast<unsigned>(count))
            throw std::runtime_error("Codeforces 返回的提交条数超出请求范围");
        const auto page = parsePage(entries, owner);
        const bool end = entries.size() < static_cast<unsigned>(count);
        if (resuming) {
            if (offset > 1 && (page.metadata.empty() || page.newest < resumeTail)) {
                // Don't commit a disconnected page. Walk back until the saved
                // range overlaps, then continue forward from that page.
                offset = std::max(1, offset - advance);
                continue;
            }
            if (page.metadata.empty())
                throw std::runtime_error("Codeforces 续传分页意外为空，已保留同步进度，请稍后重试");
            resuming = false;
        }
        if (offset == 1) head = page.newest;
        if (offset > 1) checkProgress(page, lastTail, end);
        lastTail = page.oldest;

        if (history) {
            if (offset == 1 && end) {
                save(page, finishedAt(head), true);
                return;
            }
            if (offset == 1) checkpoint["initialHead"] = head;
            if (!end) {
                offset += advance;
                checkpoint["offset"] = offset;
                checkpoint["tail"] = page.oldest;
            } else {
                // Refresh the head after a multi-page history import. New submissions
                // can shift every offset while the history is being fetched.
                checkpoint["catchUp"] = true;
                checkpoint.removeMember("tail");
                history = false;
                offset = 1;
                lastTail = 0;
            }
            save(page, checkpoint, false);
            continue;
        }

        const auto previous = checkpoint.get(incremental ? "watermark" : "initialHead", 0).asInt64();
        if (offset == 1 && head == 0 && previous > 0)
            throw std::runtime_error("Codeforces 意外返回空提交列表，已保留上次同步进度");
        const auto floor = oldestPending > 0 ? std::min(previous, oldestPending) : previous;
        if (end || (floor > 0 && page.oldest <= floor)) {
            if (!end && incremental && !owner.empty() && findGaps) {
                const auto gaps = findGaps(page.oldest);
                if (!gaps.empty()) {
                    repairSources(gaps, page, offset, head, checkpoint, owner, read, save);
                    return;
                }
            }
            save(page, finishedAt(head), true);
            return;
        }
        // Keep the old watermark until the full interval has been committed.
        save(page, checkpoint, false);
        offset += advance;
    }
}

}  // namespace submissions
