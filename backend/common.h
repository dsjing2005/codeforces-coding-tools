#pragma once

#include <drogon/drogon.h>
#include <future>
#include <memory>
#include <stdexcept>
#include <string>

using Database = drogon::orm::DbClient;
using JsonValue = Json::Value;

struct ApiError : std::runtime_error {
    const int status;
    ApiError(int status, const std::string &message)
        : std::runtime_error(message), status(status) {}
};

inline std::string encodeJson(const JsonValue &value) {
    Json::StreamWriterBuilder options;
    options["indentation"] = "";
    return Json::writeString(options, value);
}

inline JsonValue decodeJson(const std::string &text) {
    const Json::CharReaderBuilder options;
    const auto reader = std::unique_ptr<Json::CharReader>(options.newCharReader());
    JsonValue result;
    std::string errors;
    if (!reader->parse(text.data(), text.data() + text.size(), &result, &errors)) {
        throw std::runtime_error("无法解析 JSON 数据");
    }
    return result;
}

template <typename... Args>
JsonValue queryJson(Database &db, const std::string &sql, Args &&...args) {
    const auto rows = db.execSqlSync(sql, std::forward<Args>(args)...);
    return rows.empty() || rows[0][0].isNull()
        ? JsonValue() : decodeJson(rows[0][0].as<std::string>());
}

template <typename Function>
auto transact(Database &db, Function &&operation) {
    auto committed = std::make_shared<std::promise<bool>>();
    auto result = committed->get_future();
    auto tx = db.newTransaction([committed](bool ok) { committed->set_value(ok); });
    if (!tx) {
        throw std::runtime_error("无法取得数据库事务");
    }
    try {
        auto value = operation(*tx);
        tx.reset();
        if (!result.get()) {
            throw std::runtime_error("数据库事务提交失败");
        }
        return value;
    } catch (...) {
        if (tx) {
            tx->rollback();
        }
        throw;
    }
}
