#include "review_model.h"
#include "local_model_process.h"

#include <algorithm>
#include <charconv>
#include <chrono>
#include <thread>
#include <windows.h>

namespace {

bool includesModel(const JsonValue &body, const std::string &model) {
    if (!body.isObject() || !body["data"].isArray()) return false;
    const auto &models = body["data"];
    return std::any_of(models.begin(), models.end(), [&](const JsonValue &item) {
        return item.isObject() && item["id"] == model;
    });
}

JsonValue completionBody(const std::string &model, const std::string &instructions,
                         const std::string &material, int tokens) {
    JsonValue body(Json::objectValue);
    body["model"] = model;
    body["temperature"] = 0;
    body["max_tokens"] = tokens;
    auto &messages = body["messages"];
    messages[0]["role"] = "system";
    messages[0]["content"] = instructions;
    messages[1]["role"] = "user";
    messages[1]["content"] = material;
    return body;
}

const JsonValue &completionChoice(const JsonValue &reply) {
    static const JsonValue empty;
    return reply.isObject() && reply["choices"].isArray() && !reply["choices"].empty() &&
        reply["choices"][0].isObject() ? reply["choices"][0] : empty;
}

JsonValue parseDecision(const JsonValue &choice, const char *error) {
    if (choice.isObject() && choice["message"].isObject() && choice["message"]["content"].isString()) {
        try {
            const auto decision = decodeJson(choice["message"]["content"].asString());
            if (decision.isObject()) return decision;
        } catch (const std::runtime_error &) {}
    }
    throw ApiError(502, error);
}

void checkDeepSeekResponse(drogon::ReqResult result, const drogon::HttpResponsePtr &response, bool dispatched) {
    if (result != drogon::ReqResult::Ok || !response) {
        if (dispatched) throw std::runtime_error("DeepSeek dispatch outcome is unknown");
        throw ApiError(503, "无法连接 DeepSeek，请检查网络后重试");
    }
    switch (response->statusCode()) {
        case drogon::k200OK: return;
        case drogon::k401Unauthorized:
        case drogon::k403Forbidden:
            throw ApiError(422, "DeepSeek API Key 无效或没有访问权限，请检查后重新绑定");
        case drogon::k402PaymentRequired:
            throw ApiError(422, "DeepSeek API 账户余额不足，请充值后重试");
        case drogon::k429TooManyRequests:
            throw ApiError(429, "DeepSeek 请求过于频繁，请稍后重试");
        default:
            throw ApiError(502, "DeepSeek 暂时无法处理请求，请稍后重试");
    }
}

std::string deepSeekOrigin() {
    // Integration tests can replace the transport with a loopback fixture.
    char buffer[16];
    const auto size = GetEnvironmentVariableA("CF_DEEPSEEK_TEST_PORT", buffer, sizeof(buffer));
    if (!size) return "https://api.deepseek.com";
    int port = 0;
    if (size < sizeof(buffer)) {
        const auto parsed = std::from_chars(buffer, buffer + size, port);
        if (parsed.ec == std::errc{} && parsed.ptr == buffer + size && port >= 1024 && port <= 65535) {
            return "http://127.0.0.1:" + std::to_string(port);
        }
    }
    throw std::runtime_error("Invalid CF_DEEPSEEK_TEST_PORT");
}

}  // namespace

LocalReviewModel::LocalReviewModel(trantor::EventLoop *loop, int port)
    : client_(drogon::HttpClient::newHttpClient("http://127.0.0.1:" + std::to_string(port), loop)), port_(port) {}

LocalReviewModel::~LocalReviewModel() = default;

LocalReviewModel::Service LocalReviewModel::probe(const std::string &model) {
    auto request = drogon::HttpRequest::newHttpRequest();
    request->setPath("/health");
    const auto [result, response] = client_->sendRequest(request, 1.5);
    if (result != drogon::ReqResult::Ok || !response) return Service::unreachable;
    const auto health = response->getJsonObject();
    if (response->statusCode() == drogon::k503ServiceUnavailable && health && health->isObject()) {
        const auto &error = (*health)["error"];
        if (error.isObject() && error["message"] == "Loading model") return Service::loading;
    }
    if (response->statusCode() != drogon::k200OK || !health || !health->isObject() ||
        (*health)["status"] != "ok") return Service::conflict;

    auto list = drogon::HttpRequest::newHttpRequest();
    list->setPath("/v1/models");
    const auto [listResult, reply] = client_->sendRequest(list, 1.5);
    if (listResult != drogon::ReqResult::Ok || !reply) return Service::unreachable;
    const auto models = reply->getJsonObject();
    return reply->statusCode() == drogon::k200OK && models && includesModel(*models, model)
        ? Service::ready : Service::conflict;
}

void LocalReviewModel::waitUntilReady(const std::string &model) {
    using namespace std::chrono;
    const std::lock_guard<std::mutex> lock(startupLock_);
    const auto conflict = [] {
        return ApiError(503, "本地模型端口被占用，请检查 llama-server 别名 qwen-feedback 或更换端口");
    };
    if (process_ && !process_->running()) process_.reset();
    auto state = probe(model);
    if (state == Service::ready) return;
    if (state == Service::conflict) throw conflict();
    if (!process_ && state == Service::unreachable) {
        if (LocalModelProcess::portOccupied(port_)) {
            state = probe(model);
            if (state == Service::ready) return;
            if (state != Service::loading) throw conflict();
        } else {
            process_ = std::make_unique<LocalModelProcess>(port_);
        }
    }

    const auto deadline = steady_clock::now() + seconds(60);
    while (steady_clock::now() < deadline) {
        std::this_thread::sleep_for(milliseconds(300));
        state = probe(model);
        if (process_ && !process_->running()) {
            process_.reset();
            if (state == Service::ready) return;
            if (state == Service::conflict || LocalModelProcess::portOccupied(port_)) throw conflict();
            throw ApiError(503, "本地 llama-server 启动后退出，请查看 model.err.log");
        }
        if (state == Service::ready) return;
        if (state == Service::conflict) {
            process_.reset();
            throw conflict();
        }
    }
    process_.reset();
    throw ApiError(503, "等待本地 Qwen 加载超时，请查看 model.err.log 后重试");
}

JsonValue LocalReviewModel::complete(const std::string &model, const ReviewPrompt &prompt) {
    waitUntilReady(model);
    auto body = completionBody(model, prompt.instructions, prompt.material, 720);
    body["chat_template_kwargs"]["enable_thinking"] = false;
    body["response_format"]["type"] = "json_schema";
    body["response_format"]["schema"] = prompt.schema;
    auto request = drogon::HttpRequest::newHttpJsonRequest(body);
    request->setMethod(drogon::Post);
    request->setPath("/v1/chat/completions");
    const auto [result, response] = client_->sendRequest(request, 110);
    if (result != drogon::ReqResult::Ok || !response) {
        throw ApiError(503, "本地模型当前无法分析，请确认模型就绪后重试");
    }
    const auto reply = response->getJsonObject();
    if (response->statusCode() != drogon::k200OK) {
        if (reply && (*reply)["error"].isObject() && (*reply)["error"]["type"] == "exceed_context_size_error") {
            throw ApiError(422, "完整提交历史超过本地模型的上下文容量");
        }
        throw ApiError(503, "本地模型当前无法分析，请确认模型就绪后重试");
    }
    return parseDecision(reply ? completionChoice(*reply) : JsonValue{}, "本地模型返回的分析格式有误");
}

static JsonValue parseAssistReply(const std::shared_ptr<JsonValue> &reply, const JsonValue &params, JsonValue &metrics);

JsonValue LocalReviewModel::assist(const ReviewPrompt &prompt, const JsonValue &params, JsonValue &metrics) {
    waitUntilReady(localReviewModel);
    auto body = completionBody(localReviewModel, prompt.instructions, prompt.material, params["max_tokens"].asInt());
    body["seed"] = params["seed"];
    body["chat_template_kwargs"]["enable_thinking"] = params["enable_thinking"].asBool();
    body["response_format"]["type"] = "json_schema";
    body["response_format"]["schema"] = prompt.schema;
    auto request = drogon::HttpRequest::newHttpJsonRequest(body);
    request->setMethod(drogon::Post);
    request->setPath("/v1/chat/completions");
    const auto [result, response] = client_->sendRequest(request, params["timeout"].asInt());
    if (result == drogon::ReqResult::Timeout) throw ApiError(504, "本地生成超时，请稍后重试");
    if (result != drogon::ReqResult::Ok || !response)
        throw ApiError(503, "本地模型连接中断，请重试");
    const auto reply = response->getJsonObject();
    if (response->statusCode()!=drogon::k200OK || !reply || !reply->isObject())
        throw ApiError(502, "本地模型拒绝请求，请检查上下文长度和模型服务");
    return parseAssistReply(reply, params, metrics);
}

static JsonValue parseAssistReply(const std::shared_ptr<JsonValue> &reply, [[maybe_unused]] const JsonValue &params, JsonValue &metrics) {
    const auto &choice = completionChoice(*reply);
    const auto &usage = (*reply)["usage"];
    if (usage.isObject()) for (const auto *key : {"prompt_tokens","completion_tokens"})
        if (usage[key].isUInt()) metrics[key] = usage[key];
    if (choice["finish_reason"].isString()) {
        const auto reason = choice["finish_reason"].asString();
        metrics["finish"] = reason=="stop" || reason=="length" ? reason : "other";
    }
    if (metrics["finish"]=="length") throw ApiError(422, "输出已截断，未保存不完整结果");
    if (metrics["finish"]!="stop") throw ApiError(502, "模型没有正常结束，请重试");
    if (!choice["message"].isObject() || !choice["message"]["content"].isString() ||
        choice["message"]["content"].asString().find_first_not_of(" \t\r\n")==std::string::npos)
        throw ApiError(502, "模型返回空内容");
    return parseDecision(choice, "模型返回的 JSON 格式无效");
}

DeepSeekReviewModel::DeepSeekReviewModel(trantor::EventLoop *loop)
    : client_(drogon::HttpClient::newHttpClient(deepSeekOrigin(), loop)),
      keyClient_(drogon::HttpClient::newHttpClient(deepSeekOrigin(), loop)) {}

void DeepSeekReviewModel::checkKey(const std::string &key, const std::string &model) {
    auto request = drogon::HttpRequest::newHttpRequest();
    request->setPath("/models");
    request->addHeader("Authorization", "Bearer " + key);
    const auto [result, response] = keyClient_->sendRequest(request, 15);
    checkDeepSeekResponse(result, response, false);
    const auto data = response->getJsonObject();
    if (!data || !data->isObject() || !(*data)["data"].isArray()) {
        throw ApiError(502, "DeepSeek 返回了无效的模型列表，请稍后重试");
    }
    if (!includesModel(*data, model)) {
        throw ApiError(422, "该 DeepSeek API Key 无法访问所需的模型");
    }
}

std::optional<JsonValue> DeepSeekReviewModel::complete(const std::string &model, const ReviewPrompt &prompt,
                                                       const std::function<std::string()> &beginDispatch) {
    auto example = decodeJson(R"({"status":"question","summary":"","question":"你的循环何时退出？",
        "topic":"","issueKey":"none","skillKey":"","skillReason":"","skillEvidenceRefs":[],"skills":[],"evidenceRefs":[]})");
    if (prompt.schema["properties"].isMember("practice")) example["practice"] = "";
    const auto system = prompt.instructions + "\n严格使用这个 JSON Schema：" + encodeJson(prompt.schema) +
        "\nJSON 格式示例：" + encodeJson(example);
    const auto response = send(completionBody(model, system, prompt.material, 1400), 110, beginDispatch);
    if (!response) return std::nullopt;
    const auto reply = response->getJsonObject();
    const auto &choice = reply ? completionChoice(*reply) : JsonValue{};
    if (!choice.isObject() || choice["finish_reason"] != "stop") {
        throw ApiError(502, "DeepSeek 未返回完整的复盘结果，请重试");
    }
    return parseDecision(choice, "DeepSeek 返回的分析格式有误，请重试");
}

std::optional<JsonValue> DeepSeekReviewModel::assist(const ReviewPrompt &prompt, const JsonValue &params,
        JsonValue &metrics, const std::function<std::string()> &beginDispatch) {
    const auto system = prompt.instructions + "\n严格按此 JSON Schema 返回一个 JSON 对象：" + encodeJson(prompt.schema);
    const auto response = send(completionBody(deepSeekReviewModel, system, prompt.material,
        params["max_tokens"].asInt()), params["timeout"].asInt(), beginDispatch);
    if (!response) return std::nullopt;
    const auto reply = response->getJsonObject();
    if (!reply || !reply->isObject()) throw ApiError(502, "DeepSeek 返回的响应格式无效");
    return parseAssistReply(reply, params, metrics);
}

drogon::HttpResponsePtr DeepSeekReviewModel::send(JsonValue body, int timeout,
        const std::function<std::string()> &beginDispatch) {
    body["thinking"]["type"] = "disabled";
    body["response_format"]["type"] = "json_object";
    auto request = drogon::HttpRequest::newHttpJsonRequest(body);
    request->setMethod(drogon::Post);
    request->setPath("/chat/completions");
    const auto key = beginDispatch();
    if (key.empty()) return nullptr;
    request->addHeader("Authorization", "Bearer " + key);
    const auto [result, response] = client_->sendRequest(request, timeout);
    checkDeepSeekResponse(result, response, true);
    return response;
}
