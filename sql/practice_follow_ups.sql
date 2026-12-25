-- Group results and timers stop at ended_at. A follow-up can still be solved later.
-- Compute the boundary BEFORE filtering. A new ordinary practice session also
-- ends the old attribution window, even when the next slot has no diagnosis.
CREATE OR REPLACE VIEW practice_follow_ups AS
WITH assignments AS (
    SELECT s.profile_id,i.session_id,i.position,i.problem_id,s.recommended_at,s.ended_at,
           i.skipped_at,i.focus_diagnosis_run_id,
           coalesce(i.focus_skill,CASE WHEN i.position=1 THEN s.recommendation->'reinforcement'->>'skill' END) AS focus_skill,
           i.recommended_rating,
           coalesce(i.focus_topic,CASE WHEN i.position=1 THEN s.recommendation#>>'{reinforcement,topic}' END) AS topic,
           i.focus_topic IS NULL AND i.focus_diagnosis_run_id IS NULL AS reinforcement,
           lead(s.recommended_at) OVER (
               PARTITION BY s.profile_id,i.problem_id ORDER BY s.recommended_at,s.id
           ) AS next_assignment
    FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id
)
SELECT t.*,a.accepted_at,a.settled AS attempts,
       coalesce(a.accepted_at,t.skipped_at,a.last_activity_at) AS outcome_at,
       CASE WHEN a.accepted_at IS NOT NULL THEN 'accepted'
            WHEN a.pending>0 THEN 'judging'
            WHEN t.skipped_at IS NOT NULL THEN 'skipped'
            WHEN a.settled>=3 THEN 'blocked'
            WHEN a.settled>0 THEN 'attempted' ELSE 'assigned' END AS outcome,
       a.pending,coalesce(a.accepted_at>t.ended_at,false) AS late
FROM assignments t
CROSS JOIN LATERAL practice_attempt_summary(t.profile_id,t.problem_id,t.recommended_at,
    least(date_trunc('second',t.next_assignment),statement_timestamp())) a
WHERE t.topic IS NOT NULL OR t.focus_diagnosis_run_id IS NOT NULL;

-- The training report and AI review must use the same saved instructions.
-- A model suggestion belongs exclusively to the first slot of its group.
CREATE OR REPLACE VIEW practice_follow_up_details AS
SELECT f.*,p.contest_id,p.problem_index,p.title,k.label AS skill_label,
       CASE WHEN f.position=1 THEN s.recommendation#>>'{origin,practice}' END AS origin_practice,
       CASE WHEN f.position=1 THEN s.recommendation#>>'{origin,variant,reason}' END AS reason,
       coalesce(CASE WHEN f.position=1 THEN s.recommendation#>>'{origin,variant,task}' END,
                mark.practice_requirement) AS task,
       coalesce(f.position=1 AND s.recommendation#>>'{feedback,retry}'='true',false) AS retry
FROM practice_follow_ups f
JOIN practice_sessions s ON s.id=f.session_id
JOIN problems p ON p.id=f.problem_id
LEFT JOIN practice_skills k ON k.skill_key=f.focus_skill
LEFT JOIN problem_skills mark ON mark.contest_id=p.contest_id AND mark.problem_index=p.problem_index
                             AND mark.skill_key=f.focus_skill;

CREATE OR REPLACE VIEW diagnostic_variants AS
SELECT m.run_id, m.profile_id, m.problem_id AS origin_problem_id, m.topic, m.skill_key,
       CASE WHEN m.skill_key IS NULL THEN m.issue_key END AS topic_issue,
       v.session_id, v.position, v.problem_id AS variant_problem_id, v.focus_skill, v.recommended_at,
       v.outcome_at,v.outcome,v.recommended_rating,v.attempts,v.pending,v.next_assignment
FROM practice_follow_ups v JOIN diagnostic_memory m ON m.run_id=v.focus_diagnosis_run_id AND m.profile_id=v.profile_id;
