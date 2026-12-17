#pragma once

#include "review_model.h"
#include <cstdint>
#include <optional>
#include <trantor/utils/ConcurrentTaskQueue.h>

class SyncRunner;

class AnalysisRunner {
public:
    AnalysisRunner(Database &db, SyncRunner &sync, trantor::EventLoop *loop, int modelPort);
    bool deepSeekConfigured();
    void bindDeepSeek(const std::string &key);
    void unbindDeepSeek();
    JsonValue status(std::int64_t session, int position);
    JsonValue acceptedSource(std::int64_t session, int position, std::int64_t submission);
    JsonValue request(std::int64_t session, int position, const std::string &action,
                      const std::string &text, const std::optional<std::string> &reflection);
    void recover();
    JsonValue assistStatus(std::int64_t session, int position);
    JsonValue assist(std::int64_t session, int position, const JsonValue &body);

private:
    static bool selectCloudModel(Database &tx);
    std::string beginAssistDispatch(std::int64_t run);
    void runAssist(std::int64_t run, const JsonValue &item, const JsonValue &input, JsonValue params);
    void analyze(std::int64_t session, int position, std::int64_t attempt);
    std::string beginCloudDispatch(std::int64_t session, int position, std::int64_t attempt);

    Database &db_;
    SyncRunner &sync_;
    LocalReviewModel localModel_;
    DeepSeekReviewModel cloudModel_;
    trantor::ConcurrentTaskQueue worker_{1, "cf-analysis"};
};
