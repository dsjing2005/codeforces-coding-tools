#pragma once

#include "common.h"

#include <functional>
#include <memory>
#include <mutex>
#include <optional>

inline constexpr auto localReviewModel = "qwen-feedback";
inline constexpr auto deepSeekReviewModel = "deepseek-flash";

struct ReviewPrompt {
    std::string instructions;
    std::string material;
    JsonValue schema;
};

class LocalModelProcess;

class LocalReviewModel {
public:
    LocalReviewModel(trantor::EventLoop *loop, int port);
    ~LocalReviewModel();
    JsonValue complete(const std::string &model, const ReviewPrompt &prompt);
    JsonValue assist(const ReviewPrompt &prompt, const JsonValue &params, JsonValue &metrics);

private:
    void waitUntilReady(const std::string &model);
    enum class Service { unreachable, loading, ready, conflict };
    Service probe(const std::string &model);

    drogon::HttpClientPtr client_;
    int port_;
    std::mutex startupLock_;
    std::unique_ptr<LocalModelProcess> process_;
};

class DeepSeekReviewModel {
public:
    explicit DeepSeekReviewModel(trantor::EventLoop *loop);
    void checkKey(const std::string &key, const std::string &model);
    // The callback grants a one-time dispatch only after the database records it.
    std::optional<JsonValue> complete(const std::string &model, const ReviewPrompt &prompt,
                                      const std::function<std::string()> &beginDispatch);
    std::optional<JsonValue> assist(const ReviewPrompt &prompt, const JsonValue &params, JsonValue &metrics,
                                    const std::function<std::string()> &beginDispatch);

private:
    drogon::HttpResponsePtr send(JsonValue body, int timeout, const std::function<std::string()> &beginDispatch);
    drogon::HttpClientPtr client_;
    drogon::HttpClientPtr keyClient_;
};
