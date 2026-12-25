CREATE OR REPLACE VIEW diagnostic_follow_ups AS
WITH all_diagnoses AS (
    SELECT m.run_id,m.profile_id,m.problem_id,m.topic,m.issue_key,m.skill_key,
           CASE WHEN m.skill_key IS NULL THEN m.issue_key END AS topic_issue,
           r.session_id,r.position,coalesce(r.focus_updated_at,r.completed_at) AS completed_at,
           c.state IN ('queued','running') AS reviewing,
           (c.state IN ('diagnosis','queued','running','failed','cancelled','cloud_unknown')
               OR (c.state='insufficient' AND r.focus_state='confirmed'))
               AND (r.focus_state IS NULL OR r.focus_state='confirmed')
               AND r.reflection=i.reflection AND r.id=(
               SELECT id FROM practice_review_runs
               WHERE session_id=r.session_id AND position=r.position ORDER BY id DESC LIMIT 1
           ) AS is_current
    FROM diagnostic_memory m JOIN practice_review_runs r ON r.id=m.run_id
    JOIN practice_reviews c USING (session_id,position)
    JOIN practice_items i USING (session_id,position)
), diagnoses AS (
    SELECT DISTINCT ON (d.profile_id,d.problem_id,d.topic,d.skill_key,d.topic_issue) d.*
    FROM all_diagnoses d
    WHERE d.is_current OR EXISTS (
        SELECT 1 FROM practice_items i WHERE i.focus_diagnosis_run_id=d.run_id
    )
    ORDER BY d.profile_id,d.problem_id,d.topic,d.skill_key,d.topic_issue,
             d.is_current DESC,d.completed_at DESC,d.run_id DESC
), rounds AS MATERIALIZED (
    -- One owner per skill. Topic-only issues keep independent rounds.
    SELECT d.*,first_value(d.run_id) OVER w AS owner,first_value(d.completed_at) OVER w AS started_at
    FROM diagnoses d
    WINDOW w AS (PARTITION BY d.profile_id,d.skill_key,CASE WHEN d.skill_key IS NULL THEN d.run_id END
                 ORDER BY d.is_current DESC,d.completed_at DESC,d.run_id DESC)
), variants AS MATERIALIZED (
    -- Reanalysis can replace a run without losing the earlier assignments.
    SELECT d.run_id AS issue_id,d.owner,d.started_at,v.*
    FROM diagnostic_variants v JOIN rounds d
      ON d.profile_id=v.profile_id AND d.problem_id=v.origin_problem_id AND d.topic=v.topic
     AND d.skill_key IS NOT DISTINCT FROM v.skill_key AND d.topic_issue IS NOT DISTINCT FROM v.topic_issue
), latest AS (
    SELECT DISTINCT ON (issue_id) issue_id,variant_problem_id,focus_skill,outcome,outcome_at
    FROM variants ORDER BY issue_id,recommended_at DESC,session_id DESC,position DESC
), feedback AS (
    -- A late result can change the round total, but an older assignment must
    -- not overwrite the difficulty signal from a more recent exercise.
    SELECT DISTINCT ON (owner) owner,variant_problem_id,session_id,position,recommended_rating,
           attempts,pending,outcome,outcome_at,focus_skill,recommended_at,
           lead(outcome) OVER (PARTITION BY owner ORDER BY recommended_at DESC,session_id DESC,position DESC)
               AS previous_outcome
    FROM variants WHERE greatest(recommended_at,outcome_at)>=started_at
    ORDER BY owner,recommended_at DESC,session_id DESC,position DESC
), history AS (
    SELECT owner,
           count(DISTINCT variant_problem_id) FILTER (
               WHERE focus_skill=skill_key AND outcome='accepted') AS accepted_variants,
           count(DISTINCT variant_problem_id) FILTER (
               WHERE focus_skill=skill_key AND outcome='accepted' AND outcome_at>=started_at) AS round_accepted,
           max(greatest(recommended_at,outcome_at)) AS last_activity,
           max(outcome_at) FILTER (WHERE focus_skill=skill_key AND outcome='accepted'
                                   AND outcome_at>=started_at) AS last_success,
           -- Reassigned exercises cannot gain new submissions. A verdict on
           -- an existing submission can still arrive after reassignment.
           max(greatest(recommended_at,outcome_at)) FILTER (
               WHERE outcome='judging' OR (next_assignment IS NULL AND outcome IN ('assigned','attempted'))
           )+INTERVAL '14 days' AS pending_until,
           jsonb_agg(DISTINCT variant_problem_id) AS previous_variants
    FROM variants GROUP BY owner
)
SELECT d.run_id,d.profile_id,d.problem_id,d.topic,d.issue_key,d.skill_key,d.topic_issue,
       d.session_id,d.position,d.completed_at,d.is_current,
       v.variant_problem_id,v.focus_skill AS variant_skill,v.outcome,v.outcome_at,
       coalesce(history.accepted_variants,0) AS accepted_variants,
       coalesce(history.previous_variants,'[]'::jsonb) AS previous_variants,
       coalesce(history.round_accepted,0) AS round_accepted,
       status.schedule,
       f.variant_problem_id AS feedback_problem_id,f.session_id AS feedback_session,
       f.position AS feedback_position,f.recommended_rating AS feedback_rating,
       f.attempts AS feedback_attempts,f.outcome AS feedback_outcome,
       f.recommended_at AS feedback_assigned,greatest(d.completed_at,history.last_activity) AS last_activity,
       history.last_success+INTERVAL '24 hours' AS review_after,
       f.pending AS feedback_pending,
       CASE status.schedule
           WHEN 'spacing' THEN least(history.last_success+INTERVAL '24 hours',deadline.expires_at)
           WHEN 'pending' THEN least(history.pending_until,deadline.expires_at)
           WHEN 'ready' THEN deadline.expires_at
           WHEN 'reassess' THEN deadline.expires_at
           WHEN 'topic_done' THEN deadline.expires_at
       END AS next_schedule_change
FROM rounds d LEFT JOIN latest v ON v.issue_id=d.run_id
LEFT JOIN feedback f ON f.owner=d.owner
LEFT JOIN history ON history.owner=d.owner
CROSS JOIN LATERAL (
    SELECT greatest(d.completed_at,history.last_activity)+INTERVAL '14 days' AS expires_at
) deadline
CROSS JOIN LATERAL (
    SELECT CASE WHEN NOT d.is_current THEN 'inactive'
            WHEN d.run_id<>d.owner THEN 'superseded'
            WHEN d.reviewing THEN 'reviewing'
            WHEN history.round_accepted>=2 THEN 'complete'
            WHEN deadline.expires_at<=CURRENT_TIMESTAMP THEN 'expired'
            WHEN history.pending_until>CURRENT_TIMESTAMP THEN 'pending'
            WHEN f.outcome='accepted' AND f.focus_skill IS NULL AND f.outcome_at>=d.completed_at THEN 'topic_done'
            WHEN f.outcome IN ('skipped','blocked') AND f.previous_outcome IN ('skipped','blocked')
                 THEN 'reassess'
            -- A late solve of an older variant starts spacing too. Keep the
            -- newest assignment as the independent difficulty signal.
            WHEN history.round_accepted=1
                 AND history.last_success>CURRENT_TIMESTAMP-INTERVAL '24 hours'
                 AND NOT EXISTS (
                     SELECT 1 FROM practice_progress i WHERE i.profile_id=d.profile_id
                       AND i.recommended_at>history.last_success AND i.accepted_at IS NOT NULL
                 ) THEN 'spacing'
            ELSE 'ready' END AS schedule
) status;
