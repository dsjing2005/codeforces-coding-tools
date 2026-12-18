#pragma once

#include "common.h"
#include "source_auth.h"
#include <chrono>
#include <mutex>
#include <trantor/utils/ConcurrentTaskQueue.h>

class SyncRunner {
public:
    SyncRunner(Database &db, trantor::EventLoop *loop, const std::string &origin);
    void request(const std::string &handle, bool full, bool rerun = false);
    JsonValue progress();
    JsonValue contests(bool refresh = false);
    JsonValue problemStatement(std::int64_t problem, std::int64_t contest, const std::string &index);
    void recover();

private:
    std::pair<drogon::ReqResult, drogon::HttpResponsePtr> requestGet(
        const drogon::HttpClientPtr &client, const std::string &path, const char *accept, double timeout,
        const SourceCredentials *credentials = nullptr);
    JsonValue get(const drogon::HttpClientPtr &client, const std::string &path,
                  const SourceCredentials *credentials = nullptr);
    void refreshContests();
    void run(const std::string &handle, bool full);
    void submissions(const std::string &handle, const SourceCredentials *credentials = nullptr,
                     bool retryMissingSources = false);
    void saveSubmissions(const JsonValue &page, const JsonValue &checkpoint, bool finish,
                         const std::string &scope, const std::string &sourceOwner);
    void scope(const std::string &name, const std::function<void()> &work);

    Database &db_;
    drogon::HttpClientPtr api_;
    drogon::HttpClientPtr contestApi_;
    drogon::HttpClientPtr statementApi_;
    std::mutex apiMutex_;
    std::chrono::steady_clock::time_point lastRequest_;
    std::mutex mutex_;
    bool running_ = false;
    bool full_ = false;
    bool pendingFull_ = false;
    std::string binding_;
    std::string error_;
    JsonValue contestEntries_{Json::arrayValue};
    Json::Int64 contestUpdatedAt_ = 0;
    std::chrono::steady_clock::time_point contestNextAttempt_;
    std::string contestError_;
    bool contestRefreshing_ = false;
    trantor::ConcurrentTaskQueue worker_{1, "cf-sync"};
    trantor::ConcurrentTaskQueue contestWorker_{1, "cf-contests"};
};
