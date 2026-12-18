#include "sync.h"
#include "problem_statement.h"
#include "practice.h"

#include <algorithm>
#include <cctype>
#include <thread>
#include <vector>
#include <drogon/utils/Utilities.h>

namespace {

bool sameHandle(const std::string &a, const std::string &b) {
    return a.size() == b.size() && std::equal(a.begin(), a.end(), b.begin(),
        [](unsigned char x, unsigned char y) { return std::tolower(x) == std::tolower(y); });
}

void markSuccess(Database &db, const std::string &name) {
    db.execSqlSync(R"(
        INSERT INTO sync_states(profile_id,scope,status,last_success_at)
        VALUES(1,$1,'ready',clock_timestamp()) ON CONFLICT (profile_id,scope)
        DO UPDATE SET status='ready',last_success_at=excluded.last_success_at,last_error=NULL
    )", name);
}

JsonValue contestEntries(const JsonValue &result) {
    if (!result.isArray()) {
        throw std::runtime_error("Codeforces 返回的比赛列表格式有误");
    }
    std::vector<JsonValue> upcoming;
    std::vector<JsonValue> current;
    std::vector<JsonValue> recent;
    for (const auto &contest : result) {
        if (!contest.isObject() || !contest["id"].isIntegral() || contest["id"].asInt64() <= 0 ||
            !contest["name"].isString() || !contest["phase"].isString()) {
            continue;
        }
        const auto phase = contest["phase"].asString();
        auto *group = &current;
        if (phase == "BEFORE") {
            group = &upcoming;
        } else if (phase == "FINISHED") {
            group = &recent;
        } else if (phase != "CODING" && phase != "PENDING_SYSTEM_TEST" && phase != "SYSTEM_TEST") {
            continue;
        }
        JsonValue entry(Json::objectValue);
        entry["id"] = contest["id"];
        entry["name"] = contest["name"];
        entry["phase"] = contest["phase"];
        const auto &start = contest["startTimeSeconds"];
        const auto &duration = contest["durationSeconds"];
        entry["startsAt"] = start.isIntegral() && start.asInt64() > 0 ? start : JsonValue();
        entry["duration"] = duration.isIntegral() && duration.asInt64() > 0 ? duration : JsonValue();
        group->push_back(std::move(entry));
    }
    const auto byStart = [](bool earliestFirst) {
        return [earliestFirst](const JsonValue &a, const JsonValue &b) {
            if (a["startsAt"].isNull() != b["startsAt"].isNull()) {
                return !a["startsAt"].isNull();
            }
            const auto aStart = a["startsAt"].asInt64();
            const auto bStart = b["startsAt"].asInt64();
            return aStart == bStart ? a["id"].asInt64() > b["id"].asInt64()
                                  : (earliestFirst ? aStart < bStart : aStart > bStart);
        };
    };
    std::sort(upcoming.begin(), upcoming.end(), byStart(true));
    std::sort(current.begin(), current.end(), byStart(false));
    std::sort(recent.begin(), recent.end(), byStart(false));
    if (recent.size() > 20) {
        recent.resize(20);
    }
    JsonValue entries(Json::arrayValue);
    for (auto *group : {&upcoming, &current, &recent}) {
        for (auto &entry : *group) {
            entries.append(std::move(entry));
        }
    }
    return entries;
}

}  // namespace

SyncRunner::SyncRunner(Database &db, trantor::EventLoop *loop, const std::string &origin)
    : db_(db), api_(drogon::HttpClient::newHttpClient(origin, loop)),
      contestApi_(drogon::HttpClient::newHttpClient(origin, loop)),
      statementApi_(drogon::HttpClient::newHttpClient(origin, loop)) {}

void SyncRunner::recover() {
    worker_.runTaskInQueue([this] {
        try {
            db_.execSqlSync(R"(
                UPDATE sync_states SET status='failed',last_error='上次同步中断，可继续同步'
                WHERE status='running'
            )");
        } catch (const std::exception &error) {
            LOG_ERROR << error.what();
        }
    });
}

void SyncRunner::request(const std::string &handle, bool full, bool rerun) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (running_) {
        if (!handle.empty() && !sameHandle(handle, binding_)) {
            throw ApiError(409, "正在处理另一项同步，请稍后重试");
        }
        pendingFull_ = pendingFull_ || (full && (!full_ || rerun));
        return;
    }
    running_ = true;
    full_ = full;
    binding_ = handle;
    error_.clear();
    worker_.runTaskInQueue([this, handle, full] {
        std::string nextHandle = handle;
        bool nextFull = full;
        for (;;) {
            std::string error;
            try {
                run(nextHandle, nextFull);
            } catch (const std::exception &failure) {
                error = failure.what();
                LOG_WARN << "Codeforces synchronization: " << error;
            }
            std::lock_guard<std::mutex> lock(mutex_);
            error_ = error;
            if (!pendingFull_) {
                running_ = false;
                binding_.clear();
                return;
            }
            pendingFull_ = false;
            full_ = true;
            nextHandle.clear();
            nextFull = true;
        }
    });
}

JsonValue SyncRunner::progress() {
    const std::lock_guard<std::mutex> lock(mutex_);
    JsonValue state(Json::objectValue);
    state["running"] = running_;
    state["binding"] = binding_;
    state["error"] = error_;
    return state;
}

JsonValue SyncRunner::contests(bool refresh) {
    const std::lock_guard<std::mutex> lock(mutex_);
    if (!contestRefreshing_ && (refresh || std::chrono::steady_clock::now() >= contestNextAttempt_)) {
        contestRefreshing_ = true;
        contestError_.clear();
        contestWorker_.runTaskInQueue([this] { refreshContests(); });
    }
    JsonValue state(Json::objectValue);
    state["entries"] = contestEntries_;
    state["refreshing"] = contestRefreshing_;
    state["updatedAt"] = contestUpdatedAt_ > 0 ? JsonValue(contestUpdatedAt_) : JsonValue();
    state["error"] = contestError_;
    return state;
}

void SyncRunner::refreshContests() {
    using namespace std::chrono;
    try {
        auto entries = contestEntries(get(contestApi_, "contest.list?gym=false"));
        const std::lock_guard<std::mutex> lock(mutex_);
        contestEntries_ = std::move(entries);
        contestUpdatedAt_ = duration_cast<seconds>(system_clock::now().time_since_epoch()).count();
        contestNextAttempt_ = steady_clock::now() + minutes(5);
        contestRefreshing_ = false;
    } catch (const std::exception &error) {
        const std::lock_guard<std::mutex> lock(mutex_);
        contestError_ = error.what();
        contestNextAttempt_ = steady_clock::now() + minutes(1);
        contestRefreshing_ = false;
        LOG_WARN << "Contest list refresh: " << contestError_;
    }
}

std::pair<drogon::ReqResult, drogon::HttpResponsePtr> SyncRunner::requestGet(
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

JsonValue SyncRunner::problemStatement(std::int64_t problem, std::int64_t contest, const std::string &index) {
    const auto existing = queryJson(db_, "SELECT sections FROM problem_statement_cache WHERE problem_id=$1", problem);
    if (!existing.isNull()) return existing;
    if (contest <= 0 || index.empty() || index.find_first_not_of(
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789") != std::string::npos) return {};

    const auto path = "/problemset/problem/" + std::to_string(contest) + "/" + index + "?locale=en";
    const auto [result, response] = requestGet(statementApi_, path, "text/html", 8);
    if (result != drogon::ReqResult::Ok || !response || response->statusCode() != drogon::k200OK ||
        response->body().size() > 2 * 1024 * 1024) return {};
    auto statement = parseProblemStatement(response->body());
    if (!statement.isNull()) {
        statement["url"] = "https://codeforces.com" + path;
        db_.execSqlSync(R"(
            INSERT INTO problem_statement_cache(problem_id,sections) VALUES($1,$2::jsonb)
            ON CONFLICT(problem_id) DO NOTHING
        )", problem, encodeJson(statement));
    }
    return statement;
}

JsonValue SyncRunner::get(const drogon::HttpClientPtr &client, const std::string &path,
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
        if (status < 400 && body && (*body)["status"].asString() == "OK") {
            return (*body)["result"];
        }
        error = body ? body->get("comment", "Codeforces 返回错误").asString() :
                       "Codeforces 返回 HTTP " + std::to_string(status);
        if (status != 429 && status < 500 && error.find("limit") == std::string::npos) {
            throw std::runtime_error(credentials ?
                "Codeforces 拒绝了源码请求，请确认 API Key 和 Secret 属于绑定的账号" : error);
        }
    }
    throw std::runtime_error(credentials ? "Codeforces 源码同步暂时失败，可再次尝试" : error);
}

void SyncRunner::scope(const std::string &name, const std::function<void()> &work) {
    db_.execSqlSync(R"(
        INSERT INTO sync_states(profile_id,scope,status,started_at)
        VALUES(1,$1,'running',clock_timestamp()) ON CONFLICT(profile_id,scope)
        DO UPDATE SET status='running',started_at=excluded.started_at,last_error=NULL
    )", name);
    try {
        work();
        if (name != "submissions" && name != "sources") {
            markSuccess(db_, name);
        }
    } catch (const std::exception &error) {
        db_.execSqlSync(R"(
            UPDATE sync_states SET status='failed',last_error=$2 WHERE profile_id=1 AND scope=$1
        )", name, std::string(error.what()));
        LOG_WARN << name << " sync: " << error.what();
    }
}

void SyncRunner::run(const std::string &requested, bool full) {
    const auto existing = db_.execSqlSync("SELECT handle FROM profiles WHERE id=1");
    std::string handle = existing.empty() ? requested : existing[0][0].as<std::string>();
    if (!requested.empty() && !sameHandle(requested, handle)) {
        throw ApiError(409, "此工作区已绑定 " + handle);
    }
    if (handle.empty()) {
        if (!full) {
            return;
        }
        throw ApiError(409, "请先绑定 Codeforces handle");
    }
    if (existing.empty()) {
        const auto info = get(api_, "user.info?handles=" + handle);
        handle = info[0]["handle"].asString();
        transact(db_, [&](Database &tx) {
            tx.execSqlSync(R"(
                INSERT INTO profiles(handle,rating,max_rating,coverage_anchor)
                SELECT x.handle,x.rating,x."maxRating",(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date
                FROM jsonb_to_record($1::jsonb) x(handle text,rating integer,"maxRating" integer)
            )", encodeJson(info[0]));
            markSuccess(tx, "profile");
            return true;
        });
    } else if (full) {
        scope("profile", [&] {
            const auto info = get(api_, "user.info?handles=" + handle);
            db_.execSqlSync(R"(
                UPDATE profiles p SET handle=x.handle,rating=x.rating,max_rating=x."maxRating"
                FROM jsonb_to_record($1::jsonb) x(handle text,rating integer,"maxRating" integer)
                WHERE p.id=1
            )", encodeJson(info[0]));
            handle = info[0]["handle"].asString();
        });
    } else if (db_.execSqlSync(R"(
        SELECT 1 FROM practice_sessions WHERE profile_id=1 AND
            (ended_at IS NULL OR ended_at>CURRENT_TIMESTAMP-INTERVAL '10 minutes') LIMIT 1
    )").empty()) {
        return;
    }

    if (full) {
        scope("rating", [&] {
            const auto history = get(api_, "user.rating?handle=" + handle);
            db_.execSqlSync(R"(
                INSERT INTO rating_changes(profile_id,contest_id,contest_name,rank,old_rating,new_rating,updated_at)
                SELECT 1,x."contestId",x."contestName",x.rank,x."oldRating",x."newRating",
                       to_timestamp(x."ratingUpdateTimeSeconds")
                FROM jsonb_to_recordset($1::jsonb) AS x("contestId" bigint,"contestName" text,rank integer,
                    "oldRating" integer,"newRating" integer,"ratingUpdateTimeSeconds" bigint)
                ON CONFLICT (profile_id,contest_id) DO UPDATE SET contest_name=excluded.contest_name,
                    rank=excluded.rank,old_rating=excluded.old_rating,new_rating=excluded.new_rating,
                    updated_at=excluded.updated_at
            )", encodeJson(history));
        });
    }

    if (db_.execSqlSync(R"(
        SELECT 1 FROM sync_states WHERE profile_id=1 AND scope='catalog'
          AND last_success_at>CURRENT_TIMESTAMP-INTERVAL '24 hours'
    )").empty()) {
        scope("catalog", [&] {
            const auto catalog = get(api_, "problemset.problems")["problems"];
            if (!catalog.isArray() || catalog.empty()) {
                throw std::runtime_error("Codeforces 题库返回空数据");
            }
            transact(db_, [&](Database &tx) {
                tx.execSqlSync("SELECT id FROM profiles WHERE id=1 FOR UPDATE");
                tx.execSqlSync("UPDATE problems SET in_catalog=false WHERE in_catalog");
                tx.execSqlSync(R"(
                    INSERT INTO problems(contest_id,problem_index,title,rating,tags,in_catalog)
                    SELECT DISTINCT ON (x."contestId",x.index) x."contestId",x.index,x.name,x.rating,
                           ARRAY(SELECT DISTINCT unnest(x.tags)),true
                    FROM jsonb_to_recordset($1::jsonb) AS x("contestId" bigint,index text,name text,
                                                          rating integer,tags text[])
                    WHERE x."contestId">0 AND x.index ~ '^[A-Za-z0-9]+$'
                    ON CONFLICT (contest_id,problem_index) DO UPDATE
                    SET title=excluded.title,rating=excluded.rating,tags=excluded.tags,in_catalog=true
                )", encodeJson(catalog));
                tx.execSqlSync(R"(
                    UPDATE submissions x SET problem_id=p.id FROM problems p
                    WHERE x.problem_id IS NULL AND x.cf_contest_id=p.contest_id AND x.cf_problem_index=p.problem_index
                )");
                applyPracticeResults(tx);
                return true;
            });
        });
    }
    bool importedWithSources = false;
    if (sourceAuthorizationConfigured(db_)) {
        scope("sources", [&] {
            const auto credentials = sourceCredentials(db_);
            submissions(handle, &credentials, full);
            importedWithSources = true;
        });
    }
    if (!importedWithSources) {
        scope("submissions", [&] { submissions(handle); });
    }
}

void SyncRunner::saveSubmissions(const JsonValue &page, const JsonValue &checkpoint, bool finish,
                                 const std::string &scopeName, const std::string &sourceOwner) {
    auto metadata = page;
    JsonValue sources(Json::arrayValue);
    for (auto &entry : metadata) {
        JsonValue source;
        JsonValue sourceCode;
        JsonValue sourceBase64;
        entry.removeMember("source", &source);
        entry.removeMember("sourceCode", &sourceCode);
        entry.removeMember("sourceBase64", &sourceBase64);
        const auto &members = static_cast<const JsonValue &>(entry)["author"]["members"];
        if (sourceOwner.empty() || !members.isArray()) continue;
        const bool owned = std::any_of(members.begin(), members.end(), [&](const JsonValue &member) {
            return sameHandle(member["handle"].asString(), sourceOwner);
        });
        if (!owned) continue;
        const auto raw = sourceCode.isString() && !sourceCode.asString().empty() ? sourceCode.asString()
            : source.isString() && !source.asString().empty() ? source.asString()
            : sourceBase64.isString() ? drogon::utils::base64Decode(sourceBase64.asString()) : std::string();
        if (!raw.empty()) {
            JsonValue record(Json::objectValue);
            record["id"] = entry["id"];
            record["code"] = drogon::utils::base64Encode(raw);
            sources.append(std::move(record));
        }
    }
    transact(db_, [&](Database &tx) {
        tx.execSqlSync("SELECT id FROM profiles WHERE id=1 FOR UPDATE");
        tx.execSqlSync(R"(
            INSERT INTO submissions(cf_submission_id,profile_id,cf_contest_id,cf_problem_index,
                                    cf_problemset_name,problem_id,submitted_at,programming_language,verdict)
            SELECT DISTINCT ON (x.id) x.id,1,(x.problem->>'contestId')::bigint,x.problem->>'index',
                   x.problem->>'problemsetName',p.id,to_timestamp(x."creationTimeSeconds"),
                   x."programmingLanguage",x.verdict
            FROM jsonb_to_recordset($1::jsonb) AS x(id bigint,problem jsonb,
                    "creationTimeSeconds" bigint,"programmingLanguage" text,verdict text)
            LEFT JOIN problems p ON p.contest_id=(x.problem->>'contestId')::bigint
                                AND p.problem_index=x.problem->>'index'
            ON CONFLICT (cf_submission_id) DO UPDATE
            SET verdict=excluded.verdict,problem_id=coalesce(excluded.problem_id,submissions.problem_id)
        )", encodeJson(metadata));
        if (!sources.empty()) {
            tx.execSqlSync(R"(
                INSERT INTO submission_sources(cf_submission_id,source_bytes)
                SELECT DISTINCT ON (x.id) x.id,decode(x.code,'base64')
                FROM jsonb_to_recordset($1::jsonb) AS x(id bigint,code text)
                JOIN submissions s ON s.cf_submission_id=x.id AND s.profile_id=1
                ON CONFLICT (cf_submission_id) DO NOTHING
            )", encodeJson(sources));
        }
        applyPracticeResults(tx);
        tx.execSqlSync(R"(
            UPDATE sync_states SET checkpoint=$1::jsonb,
                status=CASE WHEN $2::boolean THEN 'ready' ELSE status END,
                last_success_at=CASE WHEN $2::boolean THEN clock_timestamp() ELSE last_success_at END
            WHERE profile_id=1 AND scope=$3
        )", encodeJson(checkpoint), finish ? "true" : "false", scopeName);
        if (finish && scopeName == "sources") {
            tx.execSqlSync(R"(
                INSERT INTO sync_states(profile_id,scope,status,checkpoint,last_success_at)
                VALUES(1,'submissions','ready',$1::jsonb,clock_timestamp())
                ON CONFLICT(profile_id,scope) DO UPDATE SET status='ready',checkpoint=excluded.checkpoint,
                    last_success_at=excluded.last_success_at,last_error=NULL
            )", encodeJson(checkpoint));
        }
        return true;
    });
}

void SyncRunner::submissions(const std::string &handle, const SourceCredentials *credentials,
                             bool retryMissingSources) {
    const std::string scopeName = credentials ? "sources" : "submissions";
    const std::string owner = credentials ? handle : "";
    const unsigned pageSize = credentials ? 100 : 500;
    const int advance = static_cast<int>(pageSize * 9 / 10);
    auto checkpoint = queryJson(db_, R"(
        SELECT checkpoint FROM sync_states WHERE profile_id=1 AND scope=$1
    )", scopeName);
    const auto page = [&](int offset) {
        auto entries = get(api_, "user.status?handle=" + handle + "&from=" + std::to_string(offset) +
            "&count=" + std::to_string(pageSize), credentials);
        if (!entries.isArray()) {
            throw std::runtime_error("Codeforces 提交记录格式有误");
        }
        return entries;
    };
    if (!checkpoint.get("complete", false).asBool() && !checkpoint.get("catchUp", false).asBool()) {
        for (int offset = checkpoint.get("offset", 1).asInt();;) {
            auto entries = page(offset);
            if (offset == 1) {
                checkpoint["initialHead"] = entries.empty() ? JsonValue(Json::Int64(0)) : entries[0]["id"];
            }
            if (entries.size() < pageSize) {
                checkpoint["catchUp"] = true;
                saveSubmissions(entries, checkpoint, false, scopeName, owner);
                break;
            }
            offset += advance;
            checkpoint["offset"] = offset;
            saveSubmissions(entries, checkpoint, false, scopeName, owner);
        }
    }

    const auto previous = checkpoint.get("complete", false).asBool()
        ? checkpoint.get("watermark", 0).asInt64() : checkpoint.get("initialHead", 0).asInt64();
    const auto pending = db_.execSqlSync(R"(
        SELECT min(x.cf_submission_id) FROM submissions x
        WHERE x.profile_id=1 AND (x.verdict IS NULL OR x.verdict='TESTING' OR ($1::boolean AND NOT EXISTS (
            SELECT 1 FROM submission_sources s WHERE s.cf_submission_id=x.cf_submission_id
        )))
    )", retryMissingSources ? "true" : "false")[0][0];
    const auto floor = previous > 0 && !pending.isNull()
        ? std::min(previous, pending.as<Json::Int64>()) : previous;
    JsonValue newest(Json::Int64(0));
    for (int offset = 1;; offset += advance) {
        auto entries = page(offset);
        if (offset == 1 && !entries.empty()) {
            newest = entries[0]["id"];
        }
        const bool reached = entries.size() < pageSize || (floor > 0 &&
            std::any_of(entries.begin(), entries.end(), [&](const JsonValue &entry) {
                return entry["id"].asInt64() <= floor;
            }));
        if (reached) {
            JsonValue complete(Json::objectValue);
            complete["complete"] = true;
            complete["watermark"] = newest;
            saveSubmissions(entries, complete, true, scopeName, owner);
            return;
        }
        saveSubmissions(entries, checkpoint, false, scopeName, owner);
    }
}
