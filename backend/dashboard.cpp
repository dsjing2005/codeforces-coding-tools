#include "dashboard.h"
#include "practice.h"
#include "practice_progress.h"
#include "review_model.h"

#include <set>

namespace {

bool validDay(const std::string &day) {
    if (day.size() != 10) return false;
    for (size_t i = 0; i < day.size(); ++i) {
        if (i == 4 || i == 7) {
            if (day[i] != '-') return false;
        } else if (day[i] < '0' || day[i] > '9') return false;
    }
    const int year = std::stoi(day.substr(0, 4));
    const int month = std::stoi(day.substr(5, 2));
    const int date = std::stoi(day.substr(8, 2));
    if (!year || month < 1 || month > 12) return false;
    constexpr int lengths[] = {31,28,31,30,31,30,31,31,30,31,30,31};
    const bool leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    return date >= 1 && date <= lengths[month - 1] + (month == 2 && leap);
}

JsonValue records(Database &db, const std::string &type, int limit, int offset = 0,
                  const RecordFilters &filters = {}) {
    const auto &query = filters.query;
    const auto &day = filters.day;
    const auto &status = filters.status;
    if (type == "sessions") {
        return queryJson(db, R"(
            SELECT coalesce(jsonb_agg(jsonb_build_object(
                'id',id::text,'start',extract(epoch FROM recommended_at),'end',extract(epoch FROM ended_at),
                'target',target_rating,'codes',ARRAY(
                    SELECT concat(p.contest_id,p.problem_index)
                    FROM practice_items i JOIN problems p ON p.id=i.problem_id
                    WHERE i.session_id=recent.id ORDER BY i.position
                )) ORDER BY recommended_at DESC,id DESC),'[]'::jsonb)
            FROM (
                SELECT * FROM practice_sessions s WHERE profile_id=1
                  AND ($3::text='' OR EXISTS (
                      SELECT 1 FROM practice_items i JOIN problems p ON p.id=i.problem_id
                      WHERE i.session_id=s.id AND strpos(lower(concat(p.contest_id,p.problem_index,' ',p.title)),lower($3))>0
                  ))
                ORDER BY recommended_at DESC,id DESC LIMIT $1::int OFFSET $2::int
            ) recent
        )", limit, offset, query);
    }
    if (type == "ratings") {
        return queryJson(db, R"(
            SELECT coalesce(jsonb_agg(jsonb_build_object('id',contest_id,'name',contest_name,'rank',rank,
                'old',old_rating,'new',new_rating,'at',extract(epoch FROM updated_at))
                ORDER BY updated_at DESC,contest_id DESC),'[]'::jsonb)
            FROM (
                SELECT * FROM rating_changes WHERE profile_id=1
                  AND ($3::text='' OR strpos(lower(concat(contest_id,' ',contest_name)),lower($3))>0)
                ORDER BY updated_at DESC,contest_id DESC LIMIT $1::int OFFSET $2::int
            ) recent
        )", limit, offset, query);
    }
    if (type == "reviews") {
        return queryJson(db, R"(
            WITH reviews AS (
                SELECT i.session_id,i.position,p.contest_id,p.problem_index,p.title,i.reflection,
                       CASE WHEN freshness.stale THEN 'notes' ELSE coalesce(r.state,'notes') END AS state,
                       CASE WHEN r.state NOT IN ('queued','running') AND latest.reflection=i.reflection
                                 AND (latest.focus_state<>'pending' OR latest.decision->>'status'='diagnosis')
                            THEN latest.focus_state END AS focus_state,
                       greatest(i.reflection_updated_at,r.updated_at,s.recommended_at) AS updated,
                       CASE WHEN freshness.stale THEN NULL
                            WHEN r.state='question' THEN r.result->>'question'
                            WHEN r.state NOT IN ('queued','running') THEN r.result->>'summary' END AS summary
                FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id
                JOIN problems p ON p.id=i.problem_id
                LEFT JOIN practice_reviews r ON r.session_id=i.session_id AND r.position=i.position
                LEFT JOIN LATERAL (
                    SELECT reflection,focus_state,decision FROM practice_review_runs x
                    WHERE x.session_id=i.session_id AND x.position=i.position ORDER BY id DESC LIMIT 1
                ) latest ON true
                CROSS JOIN LATERAL (
                    SELECT r.state IN ('question','diagnosis','insufficient')
                           AND latest.reflection<>i.reflection AS stale
                ) freshness
                WHERE s.profile_id=1 AND (i.reflection ~ '[^[:space:]]' OR r.state IS NOT NULL)
            )
            SELECT coalesce(jsonb_agg(jsonb_build_object(
                'id',session_id::text,'position',position,'code',concat(contest_id,problem_index),
                'title',title,'state',state,'focusState',focus_state,'at',extract(epoch FROM updated),
                'note',left(reflection,160),'summary',left(summary,160))
                ORDER BY updated DESC,session_id DESC,position),'[]'::jsonb)
            FROM (
                SELECT * FROM reviews
                WHERE ($3::text='' OR strpos(lower(concat(contest_id,problem_index,' ',title,' ',reflection,' ',summary)),lower($3))>0)
                  AND ($4::text='' OR state=$4 OR ($4='followup' AND focus_state='confirmed')
                       OR ($4='pending' AND state IN ('queued','running'))
                       OR ($4='unfinished' AND state IN ('failed','cancelled','cloud_unknown','insufficient')))
                ORDER BY updated DESC,session_id DESC,position LIMIT $1::int OFFSET $2::int
            ) recent
        )", limit, offset, query, status);
    }
    if (type != "submissions") throw ApiError(400, "无效的记录类型");
    return queryJson(db, R"(
        SELECT coalesce(jsonb_agg(jsonb_build_object('id',cf_submission_id::text,
             'contest',contest,'index',idx,'title',title,'language',programming_language,
             'verdict',verdict,'at',extract(epoch FROM submitted_at),'hasSource',has_source)
             ORDER BY submitted_at DESC,cf_submission_id DESC),'[]'::jsonb)
        FROM (
            SELECT x.*,p.title,s.cf_submission_id IS NOT NULL AS has_source,coalesce(p.contest_id,x.cf_contest_id) AS contest,
                   coalesce(p.problem_index,x.cf_problem_index) AS idx
            FROM resolved_submissions x LEFT JOIN problems p ON p.id=x.problem_id
            LEFT JOIN submission_sources s ON s.cf_submission_id=x.cf_submission_id
            WHERE x.profile_id=1
              AND ($6::text='' OR (s.cf_submission_id IS NOT NULL)=($6='cached'))
              AND ($3::text='' OR strpos(lower(concat(coalesce(p.contest_id,x.cf_contest_id),
                  coalesce(p.problem_index,x.cf_problem_index),' ',p.title,' ',x.cf_submission_id)),lower($3))>0)
              AND x.submitted_at >= coalesce(nullif($4::text,'')::date::timestamp AT TIME ZONE 'Asia/Shanghai', '-infinity')
              AND x.submitted_at < coalesce((nullif($4::text,'')::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai', 'infinity')
              AND ($5::text=''
                   OR ($5='ac' AND x.verdict='OK')
                   OR ($5='failed' AND x.verdict NOT IN ('OK','TESTING','SKIPPED'))
                   OR ($5='pending' AND (x.verdict IS NULL OR x.verdict='TESTING'))
                   OR ($5='skipped' AND x.verdict='SKIPPED'))
            ORDER BY x.submitted_at DESC,x.cf_submission_id DESC LIMIT $1::int OFFSET $2::int
        ) recent
    )", limit, offset, query, day, status, filters.source);
}

JsonValue backlogPage(Database &db, int limit, int offset, const RecordFilters &filter) {
    const auto &topic = filter.topic;
    const auto &sort = filter.sort;
    if (topic.size() > 100 || topic.find('\0') != std::string::npos ||
        (!sort.empty() && sort != "recent" && sort != "attempts" && sort != "difficulty")) {
        throw ApiError(400, "无效的待补题筛选条件");
    }
    // Check for an AC across the entire history before filtering by catalog metadata.
    auto result = queryJson(db, R"(
        WITH matched AS (
            SELECT u.contest,u.idx,u.attempts,u.pending,u.last_attempt,u.verdict,p.title,p.rating,p.tags
            FROM learning_outcomes u LEFT JOIN problems p ON p.id=u.pid
            WHERE u.solved IS NULL
              AND ($3::text='' OR strpos(lower(concat(contest,idx,' ',p.title)),lower($3))>0)
              AND ($4::text='' OR $4=ANY(p.tags))
              AND ($6::text='' OR (u.pending>0)=($6='pending'))
        )
        SELECT jsonb_build_object('type','backlog','total',count(*),'entries',ARRAY(
            SELECT jsonb_build_object('contest',contest,'index',idx,'title',title,'difficulty',rating,
                   'tags',coalesce(tags,'{}'),'attempts',attempts,'at',extract(epoch FROM last_attempt),
                   'verdict',verdict,'pending',pending)
            FROM matched
            ORDER BY CASE WHEN $5::text='attempts' THEN attempts END DESC,
                     CASE WHEN $5='difficulty' THEN rating END ASC NULLS LAST,
                     last_attempt DESC,contest,idx
            LIMIT $1::int OFFSET $2::int
        )) FROM matched
    )", limit, offset, filter.query, topic, sort, filter.status);
    const auto total = result["total"].asInt64();
    result["more"] = total > offset + limit;
    result["lastPage"] = total ? (total-1)/limit+1 : Json::Int64{1};
    return result;
}

}  // namespace

JsonValue recordPage(Database &db, const std::string &type, int page, const RecordFilters &filter) {
    static const std::set<std::string> reviewFilters = {"notes","diagnosis","question","followup","pending","unfinished"};
    static const std::set<std::string> submissionFilters = {"ac","failed","pending","skipped"};
    static const std::set<std::string> backlogFilters = {"pending","settled"};
    const auto &filters = type == "reviews" ? reviewFilters : type == "backlog" ? backlogFilters : submissionFilters;
    if (filter.query.size() > 400 || filter.query.find('\0') != std::string::npos ||
        (!filter.day.empty() && !validDay(filter.day)) ||
        (!filter.source.empty() && (type != "submissions" || (filter.source != "cached" && filter.source != "missing"))) ||
        (!filter.status.empty() && !filters.count(filter.status))) {
        throw ApiError(400, "无效的筛选条件");
    }
    constexpr int pageSize = 20;
    if (type == "backlog") return backlogPage(db, pageSize, (page - 1) * pageSize, filter);
    auto entries = records(db, type, pageSize + 1, (page - 1) * pageSize, filter);
    JsonValue result;
    result["type"] = type;
    result["more"] = entries.size() > pageSize;
    if (entries.size() > pageSize) entries.resize(pageSize);
    result["entries"] = std::move(entries);
    return result;
}

JsonValue dashboard(Database &db, bool includeHistory, bool includeCoverage) {
    auto data = queryJson(db, R"(
        SELECT jsonb_build_object(
            'today', (statement_timestamp() AT TIME ZONE 'Asia/Shanghai')::date,
            'sourceConfigured', EXISTS (SELECT 1 FROM source_authorizations WHERE profile_id=1),
            'reviewRevision', (SELECT revision::text FROM review_activity WHERE id=1),
            'pendingReviews', (SELECT count(*) FROM practice_reviews WHERE state IN ('queued','running')),
            'reviewModel', CASE WHEN EXISTS (SELECT 1 FROM deepseek_authorization WHERE id=1)
                               THEN 'deepseek' ELSE 'local' END,
            'sessionId', coalesce(
                (SELECT id FROM practice_sessions WHERE profile_id=1 AND ended_at IS NULL),
                (SELECT id FROM practice_sessions WHERE profile_id=1 ORDER BY recommended_at DESC,id DESC LIMIT 1)
            ),
            'profile', (SELECT jsonb_build_object('handle',handle,'rating',rating,
                         'maxRating',max_rating) FROM profiles WHERE id=1),
            'sync', coalesce((
                SELECT jsonb_object_agg(scope,jsonb_build_object('status',status,
                       'started',extract(epoch FROM started_at),'success',extract(epoch FROM last_success_at),
                       'error',last_error,'checkpoint',checkpoint))
                FROM sync_states WHERE profile_id=1
            ),'{}'::jsonb)
        )
    )");
    const auto &sync = static_cast<const JsonValue &>(data)["sync"];
    data["ready"] = sync["submissions"]["checkpoint"].get("complete", false).asBool()
        && !sync["submissions"]["success"].isNull()
        && !sync["catalog"]["success"].isNull();
    data["reviewModelName"] = data["reviewModel"] == "deepseek" ? deepSeekReviewModel : localReviewModel;
    if (includeCoverage) {
        data["coverage"] = data["profile"].isNull() ? JsonValue() : practiceCoverage(db);
    }
    JsonValue id;
    data.removeMember("sessionId", &id);
    const auto sessionId = id.asInt64();
    data["session"] = sessionId ? practiceSession(db, sessionId) : JsonValue();
    if (includeHistory) {
        data["history"] = records(db, "sessions", 30);
        data["ratings"] = records(db, "ratings", 20);
        data["submissions"] = records(db, "submissions", 30);
    }
    return data;
}
