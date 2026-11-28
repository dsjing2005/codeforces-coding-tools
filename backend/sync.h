#pragma once

#include "common.h"
#include <chrono>
#include <mutex>
#include <trantor/utils/ConcurrentTaskQueue.h>

class SyncRunner {
public:
    SyncRunner(Database &db, trantor::EventLoop *loop, const std::string &origin);
    void request(const std::string &handle, bool full);
    JsonValue progress();
    JsonValue contests(bool refresh = false);
    void recover();

private:
    JsonValue get(const std::string &path);
    void refreshContests();
    void run(const std::string &handle, bool full);
    void submissions(const std::string &handle);
    void saveSubmissions(const JsonValue &page, const JsonValue &checkpoint, bool finish);
    void scope(const std::string &name, const std::function<void()> &work);

    Database &db_;
    drogon::HttpClientPtr api_;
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
