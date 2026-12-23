#pragma once

#include "source_auth.h"
#include <chrono>
#include <mutex>

// All Codeforces traffic shares the same request spacing, including statement pages.
class CodeforcesClient {
public:
    CodeforcesClient(trantor::EventLoop *loop, const std::string &origin);
    JsonValue profile(const std::string &handle);
    JsonValue ratings(const std::string &handle);
    JsonValue problems();
    JsonValue contests();
    JsonValue submissions(const std::string &handle, int offset, int count, const SourceCredentials *credentials);
    std::pair<drogon::ReqResult, drogon::HttpResponsePtr> fetchStatementPage(const std::string &path);

private:
    std::pair<drogon::ReqResult, drogon::HttpResponsePtr> requestGet(
        const drogon::HttpClientPtr &client, const std::string &path, const char *accept, double timeout,
        const SourceCredentials *credentials = nullptr);
    JsonValue get(const drogon::HttpClientPtr &client, const std::string &path,
                  const SourceCredentials *credentials = nullptr);

    drogon::HttpClientPtr api_;
    drogon::HttpClientPtr contestApi_;
    drogon::HttpClientPtr statementApi_;
    std::mutex apiMutex_;
    std::chrono::steady_clock::time_point lastRequest_;
};
