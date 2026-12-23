#include "codeforces_client.h"
#include "cf_handle.h"

#include <thread>

CodeforcesClient::CodeforcesClient(trantor::EventLoop *loop, const std::string &origin)
    : api_(drogon::HttpClient::newHttpClient(origin, loop)),
      contestApi_(drogon::HttpClient::newHttpClient(origin, loop)),
      statementApi_(drogon::HttpClient::newHttpClient(origin, loop)) {}

std::pair<drogon::ReqResult, drogon::HttpResponsePtr> CodeforcesClient::requestGet(
    const drogon::HttpClientPtr &client, const std::string &path, const char *accept, double timeout,
    const SourceCredentials *credentials) {
    using namespace std::chrono;
    auto request = drogon::HttpRequest::newHttpRequest();
    request->addHeader("User-Agent", "Codeforces-Practice-Guide/0.1");
    request->addHeader("Accept", accept);
    // Share one rate limit across connections without waiting for a slow response under the lock.
    {
        const std::lock_guard<std::mutex> lock(apiMutex_);
        std::this_thread::sleep_until(lastRequest_ + seconds(2));
        const std::string apiPrefix = "/api/";
        request->setPath(credentials ? apiPrefix + signedSourceRequest(path.substr(apiPrefix.size()), *credentials) : path);
        lastRequest_ = steady_clock::now();
    }
    return client->sendRequest(request, timeout);
}

std::pair<drogon::ReqResult, drogon::HttpResponsePtr> CodeforcesClient::fetchStatementPage(const std::string &path) {
    return requestGet(statementApi_, path, "text/html", 8);
}

JsonValue CodeforcesClient::get(const drogon::HttpClientPtr &client, const std::string &path,
                                const SourceCredentials *credentials) {
    using namespace std::chrono;
    std::string error;
    for (int attempt = 0; attempt < 3; ++attempt) {
        if (attempt > 0) {
            std::this_thread::sleep_for(seconds(1 << attempt));
        }
        const auto [result, response] = requestGet(client, "/api/" + path, "application/json", 18, credentials);
        if (result != drogon::ReqResult::Ok || !response) {
            error = "Codeforces 请求未完成（连接错误 " + std::to_string(static_cast<int>(result)) + "）";
            continue;
        }
        const auto status = static_cast<int>(response->statusCode());
        const auto body = response->getJsonObject();
        if (status >= 200 && status < 300 && body && body->isObject() && (*body)["status"] == "OK") {
            if (!body->isMember("result") || (*body)["result"].isNull())
                throw std::runtime_error("Codeforces 响应缺少结果");
            return std::move((*body)["result"]);
        }
        error = body && body->isObject() && (*body)["comment"].isString() ? (*body)["comment"].asString() :
                       "Codeforces 返回 HTTP " + std::to_string(status);
        if (status != 429 && status < 500 && error.find("limit") == std::string::npos) {
            throw std::runtime_error(credentials ?
                "Codeforces 拒绝了源码请求，请确认 API Key 和 Secret 属于绑定的账号" : error);
        }
    }
    throw std::runtime_error(credentials ? "Codeforces 源码同步暂时失败，可再次尝试" : error);
}

JsonValue CodeforcesClient::profile(const std::string &handle) {
    auto info = get(api_, "user.info?handles=" + handle);
    if (!info.isArray() || info.size() != 1 || !info[0].isObject() || !info[0]["handle"].isString() ||
        !validHandle(info[0]["handle"].asString()))
        throw std::runtime_error("Codeforces 账号信息格式有误");
    return std::move(info[0]);
}

JsonValue CodeforcesClient::ratings(const std::string &handle) {
    return get(api_, "user.rating?handle=" + handle);
}

JsonValue CodeforcesClient::problems() {
    auto result = get(api_, "problemset.problems");
    if (!result.isObject() || !result["problems"].isArray() || result["problems"].empty())
        throw std::runtime_error("Codeforces 题库返回空数据");
    return std::move(result["problems"]);
}

JsonValue CodeforcesClient::contests() {
    return get(contestApi_, "contest.list?gym=false");
}

JsonValue CodeforcesClient::submissions(const std::string &handle, int offset, int count,
                                        const SourceCredentials *credentials) {
    return get(api_, "user.status?handle=" + handle + "&from=" + std::to_string(offset) +
        "&count=" + std::to_string(count), credentials);
}
