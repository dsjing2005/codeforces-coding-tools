#include "model_message.h"

std::string ReviewPrompt::jsonInstructions() const {
    // The schema changes as follow-up answers arrive. A fixed example can ask
    // the provider to return a status that is no longer allowed.
    return instructions + "\n严格按此 JSON Schema 返回一个 JSON 对象：" + encodeJson(schema);
}

JsonValue parseCompletion(const std::shared_ptr<JsonValue> &reply, JsonValue *metrics) {
    if (!reply || !reply->isObject()) throw ApiError(502, "模型返回的响应格式无效");
    const JsonValue &body = *reply;
    const auto &choices = body["choices"];
    if (!choices.isArray() || choices.empty() || !choices[0].isObject())
        throw ApiError(502, "模型未返回可用结果");
    const auto &choice = choices[0];
    const auto &reason = choice["finish_reason"];
    if (metrics) {
        const auto &usage = body["usage"];
        if (usage.isObject()) {
            for (const auto *key : {"prompt_tokens", "completion_tokens"})
                if (usage[key].isUInt()) (*metrics)[key] = usage[key];
        }
        (*metrics)["finish"] = reason == "stop" || reason == "length" ? reason.asString() : "other";
    }
    if (reason == "length") throw ApiError(422, "模型输出已截断，未保存不完整结果");
    if (reason != "stop") throw ApiError(502, "模型没有正常结束，请重试");
    if (!choice["message"].isObject() || !choice["message"]["content"].isString())
        throw ApiError(502, "模型未返回文本内容");
    const auto text = choice["message"]["content"].asString();
    if (text.find_first_not_of(" \t\r\n") == std::string::npos) throw ApiError(502, "模型返回空内容");
    Json::CharReaderBuilder builder;
    Json::CharReaderBuilder::strictMode(&builder.settings_);
    builder["stackLimit"] = 64;
    builder["rejectDupKeys"] = true;
    builder["failIfExtra"] = true;
    const std::unique_ptr<Json::CharReader> reader(builder.newCharReader());
    JsonValue value;
    try {
        if (reader->parse(text.data(), text.data() + text.size(), &value, nullptr) && value.isObject())
            return value;
    } catch (const Json::Exception &) {
        // Do not expose fragments of model output or user source in error messages.
    }
    throw ApiError(502, "模型未返回完整且唯一的 JSON 对象，本次结果未采用");
}
