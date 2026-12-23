#pragma once

#include "review_model.h"
#include <cstdint>
#include <optional>
#include <trantor/utils/ConcurrentTaskQueue.h>

class StatementService;

class AnalysisRunner {
public:
    AnalysisRunner(Database &db, StatementService &statements, trantor::EventLoop *loop, int modelPort);
    void bindDeepSeek(const std::string &key);
    void unbindDeepSeek();
    JsonValue cancel(std::int64_t session, int position, std::int64_t attempt);
    JsonValue dismissFocus(std::int64_t session, int position, std::int64_t run, int revision);
    JsonValue request(std::int64_t session, int position, const std::string &action,
                      const std::string &text, const std::optional<std::string> &reflection,
                      const JsonValue &expected, const std::optional<std::string> &answerStatement);
    void recover();
    JsonValue assistStatus(std::int64_t session, int position);
    JsonValue cancelAssist(std::int64_t session, int position, std::int64_t run);
    JsonValue assist(std::int64_t session, int position, const JsonValue &body);

private:
    static bool selectCloudModel(Database &tx);
    trantor::ConcurrentTaskQueue &workerFor(bool cloud);
    void checkQueueCapacity(Database &tx, bool assist);
    void enqueueReview(bool cloud, std::int64_t session, int position, std::int64_t attempt);
    std::string beginAssistDispatch(std::int64_t run);
    void runAssist(std::int64_t run, const JsonValue &item, const JsonValue &input, JsonValue params);
    void analyze(std::int64_t session, int position, std::int64_t attempt);
    std::string beginCloudDispatch(std::int64_t session, int position, std::int64_t attempt);

    Database &db_;
    StatementService &statements_;
    LocalReviewModel localModel_;
    DeepSeekReviewModel cloudModel_;
    trantor::ConcurrentTaskQueue localWorker_{1, "cf-local"};
    trantor::ConcurrentTaskQueue cloudWorker_{1, "cf-cloud"};
};
