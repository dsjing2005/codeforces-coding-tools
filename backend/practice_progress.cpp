#include "practice_progress.h"

namespace {
constexpr int reminderSeconds = 30 * 60;
}

void lockPracticeProfile(Database &db) {
    if (db.execSqlSync("SELECT id FROM profiles WHERE id=1 FOR UPDATE").empty()) {
        throw ApiError(409, "请先绑定 Codeforces handle");
    }
}

JsonValue practiceSession(Database &db, std::int64_t sessionId) {
    return queryJson(db, R"(
        SELECT jsonb_build_object('id',s.id::text,'target',s.target_rating,'recommendation',s.recommendation,
             'start',extract(epoch FROM s.recommended_at),'period',s.period_start,
             'end',extract(epoch FROM s.ended_at),'reminderAfter',$2::integer,'items',coalesce((
                 SELECT jsonb_agg(jsonb_build_object(
                     'position',i.position,'contest',p.contest_id,'index',p.problem_index,
                     'title',p.title,'rating',i.recommended_rating,'tags',i.recommended_tags,
                     'coverageTopic',i.coverage_topic,'skillLabels',ARRAY(
                         SELECT sk.label FROM problem_skills ps JOIN practice_skills sk USING (skill_key)
                         WHERE ps.contest_id=p.contest_id AND ps.problem_index=p.problem_index
                         ORDER BY ps.skill_key
                     ),
                     'newTags', ARRAY(
                         SELECT i.coverage_topic FROM coverage_periods c
                         WHERE c.profile_id=s.profile_id AND c.starts_on=s.period_start
                           AND i.coverage_topic=ANY(c.target_tags) AND NOT EXISTS (
                             SELECT 1 FROM practice_items prior JOIN practice_sessions earlier
                                 ON earlier.id=prior.session_id
                             WHERE earlier.profile_id=s.profile_id AND earlier.period_start=s.period_start
                               AND (earlier.id<s.id OR (earlier.id=s.id AND prior.position<i.position))
                               AND i.coverage_topic=prior.coverage_topic
                         )
                     ), 'reflection',i.reflection,'skipped',i.skipped_at IS NOT NULL,'focusTopic',i.focus_topic,
                     'focusSkill',k.skill_key,'focusSkillLabel',k.label,
                     'focusRationale',mark.rationale,'focusReference',mark.reference_url,
                     'focusRequirement',mark.practice_requirement,'focusMistake',mark.common_mistake,
                     'reminderAcknowledged',i.reminder_ack_at IS NOT NULL,
                     'acceptedAt',extract(epoch FROM i.accepted_at),
                     'attempts',i.settled+i.pending,'settled',i.settled,'pending',i.pending,
                     'elapsed',i.elapsed_seconds,'running',i.is_running)
                     ORDER BY i.position)
                 FROM practice_progress i JOIN problems p ON p.id=i.problem_id
                 LEFT JOIN practice_skills k ON k.skill_key=coalesce(i.focus_skill,
                     CASE WHEN i.position=1 THEN s.recommendation->'reinforcement'->>'skill' END)
                 LEFT JOIN problem_skills mark ON mark.contest_id=p.contest_id
                     AND mark.problem_index=p.problem_index AND mark.skill_key=k.skill_key
                 WHERE i.session_id=s.id
             ),'[]'::jsonb)) FROM practice_sessions s WHERE s.id=$1 AND s.profile_id=1
    )", sessionId, reminderSeconds);
}

void applyPracticeResults(Database &tx) {
    tx.execSqlSync(R"(
        UPDATE practice_timer_segments t SET stopped_at=clock_timestamp()
        FROM practice_progress i WHERE t.session_id=i.session_id AND t.item_position=i.position
          AND i.ended_at IS NULL AND t.stopped_at IS NULL
          AND (i.accepted_at IS NOT NULL OR i.skipped_at IS NOT NULL)
    )");
    tx.execSqlSync(R"(
        UPDATE practice_sessions s SET ended_at=clock_timestamp()
        WHERE s.profile_id=1 AND s.ended_at IS NULL AND NOT EXISTS (
            SELECT 1 FROM practice_progress i WHERE i.session_id=s.id AND i.accepted_at IS NULL
              AND i.skipped_at IS NULL
        )
    )");
}

void savePracticeReflection(Database &tx, std::int64_t sessionId, int position,
                            const std::string &reflection) {
    if (reflection.size() > 8000 || reflection.find('\0') != std::string::npos) {
        throw ApiError(400, "每题想法最多 2000 字");
    }
    // Retain the question history, but don't reuse answers to a different note.
    tx.execSqlSync(R"(
        UPDATE practice_reviews r SET answer_start=jsonb_array_length(r.answers)
        FROM practice_items i WHERE i.session_id=$1 AND i.position=$2::integer
          AND r.session_id=i.session_id AND r.position=i.position AND i.reflection<>$3::text
          AND r.answer_start<jsonb_array_length(r.answers)
    )", sessionId, position, reflection);
    const auto saved = tx.execSqlSync(R"(
        UPDATE practice_items SET reflection=$3::text,
            reflection_updated_at=CASE
                WHEN reflection=$3::text THEN reflection_updated_at
                WHEN $3::text ~ '[^[:space:]]' THEN clock_timestamp()
            END,
            reflection_used_at=CASE WHEN reflection=$3::text THEN reflection_used_at END
        WHERE session_id=$1 AND position=$2::integer AND char_length($3::text)<=2000
        RETURNING position
    )", sessionId, position, reflection);
    if (saved.empty()) {
        throw ApiError(400, "每题想法最多 2000 字");
    }
}

JsonValue updatePractice(Database &db, std::int64_t sessionId, int position,
                         const std::string &action, const std::string &reflection,
                         std::optional<bool> expectLast) {
    transact(db, [&](Database &tx) {
        lockPracticeProfile(tx);
        const auto sessions = tx.execSqlSync(R"(
            SELECT ended_at IS NULL AS open FROM practice_sessions WHERE id=$1 AND profile_id=1
        )", sessionId);
        if (sessions.empty()) {
            throw ApiError(404, "没有找到这组练习");
        }
        const bool open = sessions[0][0].as<bool>();
        if (action == "end") {
            if (open) {
                tx.execSqlSync(R"(
                    UPDATE practice_timer_segments SET stopped_at=clock_timestamp()
                    WHERE session_id=$1 AND stopped_at IS NULL
                )", sessionId);
                tx.execSqlSync("UPDATE practice_sessions SET ended_at=clock_timestamp() WHERE id=$1", sessionId);
            }
            return true;
        }
        const auto items = tx.execSqlSync(R"(
            SELECT accepted_at IS NOT NULL AS accepted, skipped_at IS NOT NULL AS skipped,
                   is_running,elapsed_seconds FROM practice_progress WHERE session_id=$1 AND position=$2::integer
        )", sessionId, position);
        if (items.empty()) {
            throw ApiError(404, "没有找到这道练习题");
        }
        const bool canPractice = open && !items[0]["accepted"].as<bool>();
        const bool skipped = items[0]["skipped"].as<bool>();
        if (action == "reflection") {
            if (!tx.execSqlSync(R"(
                SELECT 1 FROM practice_reviews WHERE session_id=$1 AND position=$2::integer
                    AND state IN ('queued','running')
            )", sessionId, position).empty()) {
                throw ApiError(409, "分析已在进行中");
            }
            savePracticeReflection(tx, sessionId, position, reflection);
        } else if (action == "skip" || action == "undoSkip") {
            if (!canPractice) {
                throw ApiError(409, "此题练习已结束");
            }
            // Sync and other tabs can change the last remaining item before a click arrives.
            if (action == "skip" && !skipped && expectLast.has_value()) {
                const bool last = tx.execSqlSync(R"(
                    SELECT 1 FROM practice_progress WHERE session_id=$1 AND position<>$2::integer
                      AND accepted_at IS NULL AND skipped_at IS NULL LIMIT 1
                )", sessionId, position).empty();
                if (last != *expectLast) {
                    throw ApiError(409, "本组剩余题目已变化，本次未跳过。请核对进度后重试。");
                }
            }
            tx.execSqlSync(R"(
                UPDATE practice_items
                SET skipped_at=CASE WHEN $3='skip' THEN coalesce(skipped_at,clock_timestamp()) ELSE NULL END
                WHERE session_id=$1 AND position=$2::integer
            )", sessionId, position, action);
            if (action == "skip") {
                applyPracticeResults(tx);
            }
        } else if (action == "acknowledgeReminder") {
            if (canPractice && !skipped) {
                if (items[0]["elapsed_seconds"].as<int>() < reminderSeconds) {
                    throw ApiError(409, "这道题还未累计计时 30 分钟");
                }
                tx.execSqlSync(R"(
                    UPDATE practice_items SET reminder_ack_at=coalesce(reminder_ack_at,clock_timestamp())
                    WHERE session_id=$1 AND position=$2::integer
                )", sessionId, position);
            }
        } else if (action == "pause") {
            tx.execSqlSync(R"(
                UPDATE practice_timer_segments SET stopped_at=clock_timestamp()
                WHERE session_id=$1 AND item_position=$2::integer AND stopped_at IS NULL
            )", sessionId, position);
        } else if (action == "start") {
            if (!canPractice || skipped) {
                throw ApiError(409, "此题已结束计时");
            }
            if (!items[0]["is_running"].as<bool>()) {
                tx.execSqlSync(R"(
                    UPDATE practice_timer_segments SET stopped_at=clock_timestamp()
                    WHERE session_id=$1 AND stopped_at IS NULL
                )", sessionId);
                tx.execSqlSync("INSERT INTO practice_timer_segments(session_id,item_position) VALUES($1,$2::integer)",
                               sessionId, position);
            }
        } else {
            throw ApiError(400, "未知的练习操作");
        }
        return true;
    });
    return practiceSession(db, sessionId);
}
