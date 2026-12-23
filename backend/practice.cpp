#include "practice.h"
#include "practice_progress.h"
#include "planning.h"
#include "focus_plan.h"

#include <algorithm>

namespace {

JsonValue feedbackSnapshot(const practice::FocusNote &note, int target) {
    const auto &feedback = *note.feedback;
    JsonValue result;
    result["session"] = std::to_string(feedback.session);
    result["position"] = feedback.position;
    result["contest"] = Json::Int64(feedback.contest);
    result["index"] = feedback.index;
    result["rating"] = feedback.rating;
    result["attempts"] = feedback.attempts;
    result["pending"] = feedback.pending;
    result["outcome"] = feedback.outcome;
    result["aim"] = feedback.aim(target);
    result["retry"] = note.isRetry();
    return result;
}

JsonValue variantSnapshot(const practice::Suggestion &suggestion) {
    JsonValue detail;
    detail["reason"] = suggestion.reason;
    detail["task"] = suggestion.task;
    return detail;
}

JsonValue recommendationSnapshot(Database &db, const practice::PracticePlan &plan, const practice::Selection &selection) {
    JsonValue snapshot;
    snapshot["base"] = plan.base;
    snapshot["sample"] = plan.sample;
    snapshot["easy"] = plan.easy;
    snapshot["blocked"] = plan.blocked;
    if (selection.focus.feedback) snapshot["feedback"] = feedbackSnapshot(selection.focus, plan.target);
    if (selection.focus.diagnosisRun) {
        auto origin = queryJson(db, R"(
            SELECT jsonb_build_object('contest',p.contest_id,'index',p.problem_index,
                                      'practice',r.decision->>'practice')
            FROM diagnostic_memory d JOIN problems p ON p.id=d.problem_id
            JOIN practice_review_runs r ON r.id=d.run_id
            WHERE d.run_id=$1 AND r.automatic_focus
        )", selection.focus.diagnosisRun);
        if (!origin.isNull()) {
            if (const auto *advice = selection.focus.suggestionFor(selection.problems.front()))
                origin["variant"] = variantSnapshot(*advice);
            snapshot["origin"] = std::move(origin);
        }
    }
    const auto &topic = selection.reinforcement;
    if (!topic.topic.empty()) {
        auto &detail = snapshot["reinforcement"];
        detail["topic"] = topic.topic;
        if (!topic.skill.empty()) detail["skill"] = topic.skill;
        detail["sample"] = topic.sample;
        detail["blocked"] = topic.blocked;
    }
    return snapshot;
}

}  // namespace

JsonValue makePractice(Database &db) {
    const auto sessionId = transact(db, [](Database &tx) {
        lockPracticeProfile(tx);
        auto open = tx.execSqlSync("SELECT id FROM practice_sessions WHERE profile_id=1 AND ended_at IS NULL");
        if (!open.empty()) {
            return open[0][0].as<std::int64_t>();
        }
        const auto ready = tx.execSqlSync(R"(
            SELECT count(*) FROM sync_states WHERE profile_id=1 AND last_success_at IS NOT NULL
              AND (scope='catalog' OR (scope='submissions' AND checkpoint @> '{"complete":true}'))
        )")[0][0].as<int>();
        if (ready != 2) {
            throw ApiError(409, "首次同步完成后即可开始刷题");
        }

        const auto period = planning::currentPeriod(tx);
        tx.execSqlSync(R"(
            INSERT INTO coverage_periods(profile_id,starts_on,target_tags)
            VALUES (1,$1::date,practice_topics())
            ON CONFLICT DO NOTHING
        )", period);

        auto inputs = planning::load(tx, period);
        const auto &plan = inputs.plan;
        const auto selection = practice::chooseFour(std::move(inputs.candidates), plan, inputs.coverage, inputs.queue);
        if (selection.problems.size() != 4) {
            throw ApiError(409, "题库中还有 " + std::to_string(selection.problems.size()) +
                                " 道可选题，需要至少 4 道");
        }
        const auto id = tx.execSqlSync(R"(
            INSERT INTO practice_sessions(profile_id,period_start,target_rating,rule_version,recommended_at,recommendation)
            VALUES (1,$1::date,$2,16,CURRENT_TIMESTAMP,$3::jsonb) RETURNING id
        )", period, plan.target, encodeJson(recommendationSnapshot(tx, plan, selection)))[0][0].as<std::int64_t>();
        int position = 0;
        for (const auto &pick : selection.problems) {
            ++position;
            const auto topic = position == 1 ? selection.focus.topic : std::string{};
            const auto skill = position == 1 && selection.matchedSkill ? selection.focus.skill : std::string{};
            const auto diagnosis = position == 1 ? selection.focus.diagnosisRun : 0;
            tx.execSqlSync(R"(
                INSERT INTO practice_items(session_id,position,problem_id,recommended_rating,recommended_tags,
                                           focus_topic,focus_skill,coverage_topic,focus_diagnosis_run_id)
                SELECT $1,$2::integer,id,rating,tags,nullif($4::text,''),nullif($5::text,''),nullif($6::text,''),
                       nullif($7::bigint,0)
                FROM problems WHERE id=$3
            )", id, position, pick.id, topic, skill, pick.coverageTopic, diagnosis);
        }
        if (!selection.focus.topic.empty() && !selection.focus.isRetry()) {
            tx.execSqlSync(R"(
                UPDATE practice_items SET reflection_used_at=clock_timestamp()
                WHERE session_id=$1 AND position=$2::integer
            )", selection.focus.session, selection.focus.position);
        }
        return id;
    });
    return practiceSession(db, sessionId);
}

void addPracticePreviews(Database &db, JsonValue &history) {
    if (std::none_of(history.begin(), history.end(), [](const JsonValue &entry) {
        return entry["schedule"].asString() == "ready";
    })) return;
    const auto inputs = planning::load(db, planning::currentPeriod(db));
    const auto &queue = inputs.queue;
    const auto &candidates = inputs.candidates;
    const auto focus = practice::planFocus(candidates, inputs.plan, inputs.coverage, queue);
    std::map<std::int64_t, std::size_t> byRun;
    for (std::size_t i = 0; i < queue.notes.size(); ++i) {
        if (queue.notes[i].diagnosisRun) byRun.emplace(queue.notes[i].diagnosisRun, i);
    }
    JsonValue lookups(Json::arrayValue);
    for (auto &entry : history) {
        if (entry["schedule"] != "ready") continue;
        const auto found = byRun.find(entry["runId"].asInt64());
        if (found == byRun.end()) continue;
        const auto index = found->second;
        const auto &note = queue.notes[index];
        const auto &match = focus.matches[index];
        auto &preview = entry["preview"];
        if (!match || candidates.size() < 4) {
            preview = JsonValue();
            if (candidates.size() < 4) entry["previewIssue"] = "smallPool";
            else if (focus.contended.count(index)) entry["previewIssue"] = "claimed";
            continue;
        }
        const auto &candidate = candidates[match->candidate];
        preview["contest"] = Json::Int64(candidate.contest);
        preview["index"] = candidate.index;
        preview["title"] = candidate.title;
        preview["rating"] = candidate.rating;
        preview["matchedSkill"] = match->matchedSkill;
        preview["next"] = focus.next && focus.next->note == index;
        if (const auto *advice = note.suggestionFor(candidate))
            preview["variant"] = variantSnapshot(*advice);
        if (note.feedback) preview["feedback"] = feedbackSnapshot(note, inputs.plan.target);
        if (match->matchedSkill && note.exactMatchOnly) {
            JsonValue lookup;
            lookup["run"] = std::to_string(note.diagnosisRun);
            lookup["problem"] = Json::Int64(candidate.id);
            lookup["skill"] = note.skill;
            lookups.append(std::move(lookup));
        }
    }
    if (lookups.empty()) return;
    const auto mistakes = queryJson(db, R"(
        SELECT jsonb_object_agg(x.run,m.common_mistake)
        FROM jsonb_to_recordset($1::jsonb) AS x(run text,problem bigint,skill text)
        JOIN problems p ON p.id=x.problem
        JOIN problem_skills m ON m.contest_id=p.contest_id AND m.problem_index=p.problem_index
                              AND m.skill_key=x.skill
    )", encodeJson(lookups));
    for (auto &entry : history) {
        const auto key = entry["runId"].asString();
        if (mistakes.isMember(key)) entry["preview"]["commonMistake"] = mistakes[key];
    }
}
