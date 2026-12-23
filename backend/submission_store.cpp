#include "submission_store.h"
#include "codeforces_client.h"
#include "practice_progress.h"
#include "submission_import.h"

namespace {

Json::Int64 oldestPending(Database &db) {
    const auto rows = db.execSqlSync(R"(
        SELECT min(cf_submission_id) FROM submissions
        WHERE profile_id=1 AND (verdict IS NULL OR verdict='TESTING')
    )");
    return rows[0][0].isNull() ? 0 : rows[0][0].as<Json::Int64>();
}

std::vector<submissions::SourceGap> sourceGaps(Database &db, Json::Int64 below) {
    // Rank before filtering so fully cached stretches still count toward user.status.from.
    const auto rows = db.execSqlSync(R"(
        WITH ranked AS (
            SELECT cf_submission_id, row_number() OVER (ORDER BY cf_submission_id DESC) AS distance
            FROM submissions WHERE profile_id=1 AND cf_submission_id<$1
        )
        SELECT r.cf_submission_id, r.distance FROM ranked r
        WHERE NOT EXISTS (SELECT 1 FROM submission_sources s WHERE s.cf_submission_id=r.cf_submission_id)
        ORDER BY r.cf_submission_id DESC
    )", below);
    std::vector<submissions::SourceGap> gaps;
    gaps.reserve(rows.size());
    for (const auto &row : rows)
        gaps.push_back({row[0].as<Json::Int64>(), row[1].as<Json::Int64>()});
    return gaps;
}

void savePage(Database &db, const std::string &scope, const submissions::Page &page,
              const JsonValue &checkpoint, bool finished) {
    transact(db, [&](Database &tx) {
        lockPracticeProfile(tx);
        tx.execSqlSync(R"(
            INSERT INTO submissions(cf_submission_id,profile_id,cf_contest_id,cf_problem_index,
                                    cf_problemset_name,problem_id,submitted_at,programming_language,verdict)
            SELECT x.id,1,(x.problem->>'contestId')::bigint,x.problem->>'index',
                   x.problem->>'problemsetName',p.id,to_timestamp(x."creationTimeSeconds"),
                   x."programmingLanguage",x.verdict
            FROM jsonb_to_recordset($1::jsonb) AS x(id bigint,problem jsonb,
                    "creationTimeSeconds" bigint,"programmingLanguage" text,verdict text)
            LEFT JOIN problems p ON p.contest_id=(x.problem->>'contestId')::bigint
                                AND p.problem_index=x.problem->>'index'
            ON CONFLICT (cf_submission_id) DO UPDATE
            SET verdict=excluded.verdict,problem_id=coalesce(excluded.problem_id,submissions.problem_id)
            WHERE submissions.verdict IS DISTINCT FROM excluded.verdict
               OR (excluded.problem_id IS NOT NULL AND submissions.problem_id IS DISTINCT FROM excluded.problem_id)
        )", encodeJson(page.metadata));
        if (!page.sources.empty()) {
            tx.execSqlSync(R"(
                INSERT INTO submission_sources(cf_submission_id,source_bytes)
                SELECT x.id,decode(x.code,'base64')
                FROM jsonb_to_recordset($1::jsonb) AS x(id bigint,code text)
                JOIN submissions s ON s.cf_submission_id=x.id AND s.profile_id=1
                ON CONFLICT (cf_submission_id) DO NOTHING
            )", encodeJson(page.sources));
        }
        applyPracticeResults(tx);
        JsonValue progress = checkpoint;
        if (finished && scope == "sources") {
            // Snapshot coverage once per successful signed import, not on every dashboard poll.
            progress["coverage"] = queryJson(tx, R"(
                SELECT jsonb_build_object('total',count(*),'cached',count(s.cf_submission_id))
                FROM submissions x LEFT JOIN submission_sources s USING(cf_submission_id)
                WHERE x.profile_id=1
            )");
            tx.execSqlSync(R"(
                INSERT INTO sync_states(profile_id,scope,status,checkpoint,last_success_at)
                VALUES(1,'submissions','ready',$1::jsonb - 'repair',clock_timestamp())
                ON CONFLICT(profile_id,scope) DO UPDATE SET status='ready',checkpoint=excluded.checkpoint,
                    last_success_at=excluded.last_success_at,last_error=NULL
            )", encodeJson(checkpoint));
        }
        tx.execSqlSync(R"(
            UPDATE sync_states SET checkpoint=$1::jsonb,
                status=CASE WHEN $2::boolean THEN 'ready' ELSE status END,
                last_success_at=CASE WHEN $2::boolean THEN clock_timestamp() ELSE last_success_at END
            WHERE profile_id=1 AND scope=$3
        )", encodeJson(progress), finished ? "true" : "false", scope);
        return true;
    });
}

}  // namespace

void syncSubmissions(Database &db, CodeforcesClient &client, const std::string &handle,
                     const SourceCredentials *credentials, bool retryMissingSources) {
    const std::string scope = credentials ? "sources" : "submissions";
    auto checkpoint = queryJson(db, R"(
        SELECT checkpoint FROM sync_states WHERE profile_id=1 AND scope=$1
    )", scope);
    submissions::FindSourceGaps findGaps;
    if (credentials && retryMissingSources)
        findGaps = [&](Json::Int64 below) { return sourceGaps(db, below); };
    submissions::ingest(std::move(checkpoint), oldestPending(db), credentials ? handle : "",
        [&](int offset, int count) { return client.submissions(handle, offset, count, credentials); },
        [&](const submissions::Page &page, const JsonValue &state, bool finished) {
            savePage(db, scope, page, state, finished);
        }, findGaps);
}
