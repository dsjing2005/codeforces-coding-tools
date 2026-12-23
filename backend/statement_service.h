#pragma once

#include "common.h"
#include <functional>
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
    using Mirror = std::function<std::string(const std::string &)>;
    StatementService(Database &db, Fetch fetch, Mirror mirror)
        : db_(db), fetch_(std::move(fetch)), mirror_(std::move(mirror)) {}
    JsonValue inspect(std::int64_t problem);
    StatementResult load(std::int64_t problem, std::int64_t contest, const std::string &index);
    JsonValue check(std::int64_t session, int position);

private:
    StatementResult readOrFetch(std::int64_t problem, std::int64_t contest, const std::string &index);
    Database &db_;
    Fetch fetch_;
    Mirror mirror_;
    std::mutex mutex_;
    std::map<std::int64_t, std::shared_future<StatementResult>> pending_;
};
