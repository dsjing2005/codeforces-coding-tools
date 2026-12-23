#include "review_material.h"
#include "planning.h"
#include "reflection.h"

#include <algorithm>
#include <drogon/utils/Utilities.h>

namespace review {
JsonValue itemContext(Database &db, std::int64_t session, int position) {
    auto item = queryJson(db, R"(
        SELECT jsonb_build_object('problemId',p.id,'contest',p.contest_id,'index',p.problem_index,
            'title',p.title,'tags',to_jsonb(p.tags),'reflection',i.reflection,
            'originRun',coalesce(i.focus_diagnosis_run_id,0),
            'statement',coalesce(t.statement,''),'answers',coalesce(r.answers,'[]'::jsonb),
            'answerStart',coalesce(r.answer_start,0))
        FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id AND s.profile_id=1
        JOIN problems p ON p.id=i.problem_id
        LEFT JOIN problem_statements t ON t.problem_id=p.id
        LEFT JOIN practice_reviews r ON r.session_id=i.session_id AND r.position=i.position
        WHERE i.session_id=$1 AND i.position=$2::integer
    )", session, position);
    if (item.isNull()) throw ApiError(404, "找不到本次练习题目");
    return item;
}

namespace {

// Status and inference must use the same cutoff, including ties within a second.
// Only the worker requests the source bytes.
auto submissionRows(Database &db, std::int64_t problemId, bool includeCode) {
    return db.execSqlSync(R"(
        WITH accepted AS (
            SELECT submitted_at,cf_submission_id FROM submissions
            WHERE profile_id=1 AND problem_id=$1 AND verdict='OK'
            ORDER BY submitted_at,cf_submission_id LIMIT 1
        )
        SELECT x.cf_submission_id::text,extract(epoch FROM x.submitted_at)::bigint AS submitted,
               coalesce(x.verdict,'') AS verdict,x.programming_language,
               s.cf_submission_id IS NOT NULL AS has_source,
               CASE WHEN $2::boolean THEN coalesce(replace(encode(s.source_bytes,'base64'),chr(10),''),'') END AS source
        FROM submissions x LEFT JOIN submission_sources s ON s.cf_submission_id=x.cf_submission_id
        LEFT JOIN accepted a ON true
        WHERE x.profile_id=1 AND x.problem_id=$1
          AND x.verdict IS DISTINCT FROM 'SKIPPED'
          AND (a.cf_submission_id IS NULL OR (x.submitted_at,x.cf_submission_id)<=(a.submitted_at,a.cf_submission_id))
        ORDER BY x.submitted_at,x.cf_submission_id
    )", problemId, includeCode ? "true" : "false");
}

std::vector<SubmissionVersion> submissionVersions(Database &db, std::int64_t problemId) {
    const auto rows = submissionRows(db, problemId, true);
    std::vector<SubmissionVersion> versions;
    for (const auto &row : rows) {
        versions.push_back({row[0].as<std::string>(), row["submitted"].as<std::int64_t>(),
            row["verdict"].as<std::string>(), row["programming_language"].as<std::string>(),
            drogon::utils::base64Decode(row["source"].as<std::string>())});
    }
    return versions;
}

// Only include this assignment and the prior target for the unchanged note.
JsonValue practiceContext(Database &db, std::int64_t session, int position) {
    return queryJson(db, R"(
        SELECT jsonb_build_object('topicOptions',practice_topics(),
          'practice',jsonb_strip_nulls(jsonb_build_object(
            'assignment',CASE WHEN v.session_id IS NOT NULL THEN jsonb_build_object(
                'topic',v.topic,'skillKey',v.focus_skill,'skillLabel',k.label,
                'outcome',v.outcome,'attempts',v.attempts,'pending',v.pending,'rating',v.recommended_rating,
                'originPractice',s.recommendation#>>'{origin,practice}',
                'task',coalesce(s.recommendation#>>'{origin,variant,task}',mark.practice_requirement),
                'source',coalesce(origin.choice_source,CASE WHEN v.reinforcement THEN 'reinforcement'
                    WHEN s.recommendation->'feedback'->>'retry'='true' THEN 'retry' ELSE 'note' END),
                'origin',CASE WHEN p.id IS NOT NULL THEN concat(p.contest_id,p.problem_index) END) END,
            'previousChoice',CASE WHEN prior.run_id IS NOT NULL THEN jsonb_build_object(
                'topic',prior.topic,'skillKey',prior.skill_key,'skillLabel',prior.skill_label,
                'source',prior.choice_source)
              WHEN last_run.reflection=i.reflection AND last_run.decision->>'status'='question'
                THEN last_run.perception#>'{practiceContext,previousChoice}' END)))
        FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id
        LEFT JOIN practice_follow_ups v ON v.profile_id=s.profile_id AND v.problem_id=i.problem_id
            AND v.session_id=i.session_id AND v.position=i.position
        LEFT JOIN practice_skills k ON k.skill_key=v.focus_skill
        LEFT JOIN problems assigned ON assigned.id=i.problem_id
        LEFT JOIN problem_skills mark ON mark.contest_id=assigned.contest_id
            AND mark.problem_index=assigned.problem_index AND mark.skill_key=v.focus_skill
        LEFT JOIN diagnostic_choices origin ON origin.run_id=i.focus_diagnosis_run_id
        LEFT JOIN problems p ON p.id=origin.problem_id
        LEFT JOIN LATERAL (
            SELECT id,reflection,focus_state,decision,perception FROM practice_review_runs r
            WHERE r.session_id=i.session_id AND r.position=i.position ORDER BY id DESC LIMIT 1
        ) last_run ON true
        LEFT JOIN diagnostic_choices prior ON prior.run_id=last_run.id
            AND last_run.focus_state='confirmed' AND last_run.reflection=i.reflection
        WHERE i.session_id=$1 AND i.position=$2::integer AND s.profile_id=1
    )", session, position);
}

void addOptions(Database &db, JsonValue &input, std::int64_t problem, JsonValue priority, const JsonValue &topics) {
    const JsonValue &material = input;
    for (const auto &choice : material["practiceContext"])
        if (choice["skillKey"].isString()) priority.append(choice["skillKey"]);
    for (const auto &skill : material["truth"]["skillOptions"])
        if (skill.isMember("catalogRationale")) priority.append(skill["key"]);
    auto options = planning::reviewOptions(db, problem, priority, topics);
    if (options.empty()) return;
    int number = 0;
    for (auto &option : options) option["ref"] = "V" + std::to_string(++number);
    input["variantOptions"] = std::move(options);
}

JsonValue statementExcerpt(const JsonValue &statement, bool cloud) {
    if (statement.isNull()) return {};
    JsonValue excerpt(Json::objectValue);
    excerpt["url"] = statement["url"];
    for (const auto *key : {"time-limit","memory-limit","missingImage","interactive","incomplete","source"})
        if (statement.isMember(key)) excerpt[key] = statement[key];
    bool truncated = false;
    const auto clip = [&](const JsonValue &text, std::size_t limit) {
        const auto original = text.asString();
        auto prefix = utf8Prefix(original, limit);
        truncated = truncated || prefix.size() != original.size();
        return prefix;
    };
    excerpt["description"] = clip(statement["description"], cloud ? 24000 : 1500);
    excerpt["input"] = clip(statement["input"], cloud ? 12000 : 950);
    excerpt["output"] = clip(statement["output"], cloud ? 6000 : 400);
    if (statement.isMember("note")) excerpt["note"] = clip(statement["note"], cloud ? 6000 : 400);
    auto &samples = excerpt["examples"];
    samples = JsonValue(Json::arrayValue);
    for (const auto &example : statement["examples"]) {
        if (samples.size() == (cloud ? 10u : 2u)) {
            truncated = true;
            break;
        }
        JsonValue sample(Json::objectValue);
        sample["input"] = clip(example["input"], cloud ? 1500 : 180);
        sample["output"] = clip(example["output"], cloud ? 1500 : 180);
        samples.append(std::move(sample));
    }
    excerpt["truncated"] = truncated;
    return excerpt;
}

JsonValue perceive(Database &db, const JsonValue &item, const JsonValue &statement,
                   const std::vector<SubmissionVersion> &versions, const JsonValue &context, bool cloud) {
    JsonValue input(Json::objectValue);
    auto &facts = input["truth"];
    facts["title"] = item["title"];
    facts["tags"] = item["tags"];
    facts["statement"] = statementExcerpt(statement, cloud);
    facts["topicOptions"] = context["topicOptions"];
    const auto &answers = item["answers"];
    const auto firstAnswer = std::max(item["answerStart"].asUInt(), answers.size() > 2 ? answers.size() - 2 : 0u);
    const auto &latest = firstAnswer < answers.size() ? answers[answers.size()-1]["answer"] : item["reflection"];
    const auto points = practice::reportPoints(latest.asString());
    auto candidateTopics = item["tags"];
    if (!context["practice"].empty()) {
        input["practiceContext"] = context["practice"];
        for (const auto &choice : context["practice"]) candidateTopics.append(choice["topic"]);
    }
    JsonValue mentioned(Json::arrayValue);
    for (const auto &point : points.mentioned) {
        candidateTopics.append(point.topic);
        if (!point.skill.empty()) mentioned.append(point.skill);
    }
    // Earlier reports can expand the vocabulary but must not outrank a correction.
    if (firstAnswer < answers.size()) {
        auto earlier = item["reflection"].asString();
        for (auto i = firstAnswer; i + 1 < answers.size(); ++i) earlier += "\n" + answers[i]["answer"].asString();
        for (const auto &point : practice::reportPoints(earlier).mentioned) candidateTopics.append(point.topic);
    }
    for (const auto &point : points.excluded) {
        const bool topicMentioned = std::any_of(points.mentioned.begin(), points.mentioned.end(),
            [&](const auto &other) { return point.topic == other.topic; });
        if (!topicMentioned) input["reportHints"]["excluded"].append(point.topic);
        if (!point.skill.empty() && std::none_of(points.mentioned.begin(), points.mentioned.end(),
                [&](const auto &other) { return point.skill == other.skill; })) {
            input["reportHints"]["excluded"].append(point.skill);
        }
    }
    for (const auto &point : points.difficulties) {
        if (!point.skill.empty()) input["reportHints"]["difficulty"].append(point.skill);
    }
    facts["skillOptions"] = queryJson(db, R"(
        SELECT coalesce(jsonb_agg(jsonb_build_object(
            'key',s.skill_key,'topic',s.topic,'label',s.label,'criterion',s.criterion)
            || CASE WHEN $4::jsonb ? s.skill_key THEN '{"mentionedInReport":true}'::jsonb ELSE '{}'::jsonb END
            || CASE WHEN m.skill_key IS NOT NULL THEN jsonb_strip_nulls(jsonb_build_object(
                'catalogRationale',m.rationale,'catalogMistake',m.common_mistake,
                'catalogRequirement',m.practice_requirement)) ELSE '{}'::jsonb END
            ORDER BY ($4::jsonb ? s.skill_key) DESC,m.skill_key IS NULL,s.skill_key),'[]'::jsonb)
        FROM practice_skills s LEFT JOIN problem_skills m ON m.skill_key=s.skill_key
            AND m.contest_id=$2 AND m.problem_index=$3
        WHERE m.skill_key IS NOT NULL OR s.topic IN (SELECT jsonb_array_elements_text($1::jsonb))
    )", encodeJson(cloud ? facts["topicOptions"] : candidateTopics),
        item["contest"].asInt64(), item["index"].asString(), encodeJson(mentioned));
    if (cloud) {
        try {
            addOptions(db, input, item["problemId"].asInt64(), mentioned, candidateTopics);
        } catch (const drogon::orm::DrogonDbException &) {
            // The shortlist is optional. Keep the evidence and skill vocabulary intact.
            LOG_WARN << "Review shortlist unavailable, continuing with diagnosis only.";
        }
    }
    facts["submissions"] = submissionEvidence(versions, cloud);
    auto &reports = input["userReport"];
    reports["reflection"] = item["reflection"];
    if (reports["reflection"].asString().find_first_not_of(" \t\r\n") != std::string::npos) {
        reports["reflectionRef"] = "R1";
    }
    const bool partial = statement["missingImage"] == true || statement["incomplete"] == true ||
                         statement["source"] == "luogu";
    const auto supplement = item["statement"].asString();
    reports["knownStatement"] = cloud ? supplement :
        utf8Prefix(supplement, statement.isNull() ? 3300 : partial ? 1200 : 0);
    reports["answers"] = JsonValue(Json::arrayValue);
    for (auto i = firstAnswer; i < answers.size(); ++i) {
        JsonValue answer(Json::objectValue);
        answer["question"] = utf8Prefix(answers[i]["question"].asString(), 240);
        answer["answer"] = answers[i]["answer"];
        if (!answer["answer"].asString().empty()) {
            answer["ref"] = "A" + std::to_string(reports["answers"].size() + 1);
        }
        reports["answers"].append(std::move(answer));
    }
    auto &missing = input["missing"];
    missing = JsonValue(Json::arrayValue);
    if (statement.isNull() && item["statement"].asString().empty())
        missing.append("未获取官方题面，可补充题意和约束");
    if (statement["missingImage"] == true) missing.append("官方题面中的图片未读取");
    if (statement["incomplete"] == true) missing.append("官方样例未完整提取");
    if (supplement.size() > reports["knownStatement"].asString().size())
        missing.append(reports["knownStatement"].asString().empty() ?
            "本地模型已有官方题面，未附加补充题面" : "补充题面已按模型上下文裁剪");
    if (item["reflection"].asString().empty()) missing.append("用户未填写复盘");
    const auto &submissions = facts["submissions"];
    const auto submissionCount = submissions["total"].asUInt64();
    if (submissions["withSource"].asUInt64() < submissionCount)
        missing.append("部分提交缺少原始源码");
    if (submissionCount > 0 && !submissions["timeline"][0]["hasSource"].asBool())
        missing.append("未获取首次提交的完整源码");
    if (submissionCount > 1 && !submissions["hasComparableDiff"].asBool())
        missing.append("可比较的提交版本不足");
    const auto &diffs = submissions["adjacentDiffs"];
    if (std::any_of(diffs.begin(), diffs.end(), [](const JsonValue &diff) { return diff["truncated"].asBool(); }))
        missing.append("部分相邻源码改动仅提供节选");
    if (submissions["firstAccepted"].isNull()) missing.append("提交记录尚无 AC");
    else if (!submissions["timeline"][static_cast<Json::ArrayIndex>(submissionCount - 1)]["hasSource"].asBool())
        missing.append("未获取首次 AC 的完整源码");
    return input;
}

}  // namespace

JsonValue currentSubmissions(Database &db, std::int64_t problemId) {
    JsonValue timeline(Json::arrayValue);
    for (const auto &row : submissionRows(db, problemId, false)) {
        JsonValue entry(Json::objectValue);
        entry["id"] = row[0].as<std::string>();
        const auto verdict = row["verdict"].as<std::string>();
        entry["verdict"] = verdict.empty() ? JsonValue() : JsonValue(verdict);
        entry["hasSource"] = row["has_source"].as<bool>();
        timeline.append(std::move(entry));
    }
    return timeline;
}

Material gather(Database &db, std::int64_t session, int position, const JsonValue &item,
                const JsonValue &statement, bool cloud) {
    auto versions = submissionVersions(db, item["problemId"].asInt64());
    auto input = perceive(db, item, statement, versions, practiceContext(db, session, position), cloud);
    return {std::move(input), std::move(versions), cloud};
}

}  // namespace review
