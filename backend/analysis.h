#pragma once

#include "common.h"
#include <cstdint>
#include <optional>
#include <trantor/utils/ConcurrentTaskQueue.h>

class SyncRunner;

class AnalysisRunner {
public:
    AnalysisRunner(Database &db, SyncRunner &sync, trantor::EventLoop *loop, int modelPort);
    JsonValue status(std::int64_t session, int position);
    JsonValue request(std::int64_t session, int position, const std::string &action,
                      const std::string &text, const std::optional<std::string> &reflection);
    void recover();

private:
    void analyze(std::int64_t session, int position);
    JsonValue complete(const JsonValue &input);

    Database &db_;
    SyncRunner &sync_;
    drogon::HttpClientPtr model_;
    trantor::ConcurrentTaskQueue worker_{1, "cf-analysis"};
};
