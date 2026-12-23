#include "sync.h"
#include "practice_progress.h"
#include "codeforces_client.h"
#include "submission_store.h"
#include "cf_handle.h"

#include <algorithm>
#include <vector>

namespace {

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

SyncRunner::SyncRunner(Database &db, CodeforcesClient &client) : db_(db), client_(client) {}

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
        auto entries = contestEntries(client_.contests());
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

void SyncRunner::scope(const std::string &name, const std::function<void()> &work) {
    db_.execSqlSync(R"(
        INSERT INTO sync_states(profile_id,scope,status,started_at)
        VALUES(1,$1,'running',clock_timestamp()) ON CONFLICT(profile_id,scope)
        DO UPDATE SET status='running',started_at=excluded.started_at,last_error=NULL,
            checkpoint=sync_states.checkpoint - 'repair'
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
        const auto info = client_.profile(handle);
        handle = info["handle"].asString();
        transact(db_, [&](Database &tx) {
            tx.execSqlSync(R"(
                INSERT INTO profiles(handle,rating,max_rating,coverage_anchor)
                SELECT x.handle,x.rating,x."maxRating",(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date
                FROM jsonb_to_record($1::jsonb) x(handle text,rating integer,"maxRating" integer)
            )", encodeJson(info));
            markSuccess(tx, "profile");
            return true;
        });
    } else if (full) {
        scope("profile", [&] {
            const auto info = client_.profile(handle);
            db_.execSqlSync(R"(
                UPDATE profiles p SET handle=x.handle,rating=x.rating,max_rating=x."maxRating"
                FROM jsonb_to_record($1::jsonb) x(handle text,rating integer,"maxRating" integer)
                WHERE p.id=1
            )", encodeJson(info));
            handle = info["handle"].asString();
        });
    } else if (db_.execSqlSync(R"(
        SELECT 1 FROM practice_sync_due WHERE profile_id=1 LIMIT 1
    )").empty()) {
        return;
    }

    if (full) {
        scope("rating", [&] {
            const auto history = client_.ratings(handle);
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
            const auto catalog = client_.problems();
            transact(db_, [&](Database &tx) {
                lockPracticeProfile(tx);
                tx.execSqlSync("UPDATE problems SET in_catalog=false WHERE in_catalog");
                const auto imported = tx.execSqlSync(R"(
                    INSERT INTO problems(contest_id,problem_index,title,rating,tags,in_catalog)
                    SELECT DISTINCT ON (x."contestId",x.index) x."contestId",x.index,x.name,x.rating,
                           ARRAY(SELECT DISTINCT unnest(x.tags)),true
                    FROM jsonb_to_recordset($1::jsonb) AS x("contestId" bigint,index text,name text,
                                                          rating integer,tags text[])
                    WHERE x."contestId">0 AND x.index ~ '^[A-Za-z0-9]+$'
                    ON CONFLICT (contest_id,problem_index) DO UPDATE
                    SET title=excluded.title,rating=excluded.rating,tags=excluded.tags,in_catalog=true
                )", encodeJson(catalog));
                if (imported.affectedRows() == 0)
                    throw std::runtime_error("Codeforces 未返回有效题目，已保留原题库");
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
            syncSubmissions(db_, client_, handle, &credentials, full);
            importedWithSources = true;
        });
    }
    if (!importedWithSources) {
        scope("submissions", [&] { syncSubmissions(db_, client_, handle); });
    }
}
