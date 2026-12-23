#pragma once

#include "statement_sources.h"
#include <map>
#include <mutex>

struct StatementResult {
    JsonValue sections;
    JsonValue info;
};

// The caller supplies the same rate-limited transport used for Codeforces sync.
// Only the public, server-derived problem path is passed to it.
class StatementService {
public:
    using Fetch = std::function<std::pair<drogon::ReqResult, drogon::HttpResponsePtr>(const std::string &)>;
    StatementService(Database &db, Fetch fetch, std::vector<StatementMirror> mirrors)
        : db_(db), fetch_(std::move(fetch)), mirrors_(std::move(mirrors)) {}
    JsonValue inspect(std::int64_t problem);
    StatementResult load(std::int64_t problem);
    JsonValue check(std::int64_t session, int position);

private:
    struct Snapshot {
        std::int64_t contest;
        std::string index;
        std::string title;
        bool allowMirrors;
        StatementResult result;
    };
    Snapshot snapshot(std::int64_t problem, bool withText);
    StatementResult readOrFetch(std::int64_t problem);
    Database &db_;
    Fetch fetch_;
    std::vector<StatementMirror> mirrors_;
    std::mutex mutex_;
    std::map<std::int64_t, std::shared_future<StatementResult>> pending_;
};
