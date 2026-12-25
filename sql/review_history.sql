-- Scheduling merges repeated diagnoses. A review must still identify the
-- exact diagnosis and exercise that led to the open card.
CREATE OR REPLACE FUNCTION review_issue_history(requested_session bigint, requested_position integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
WITH item AS (
    SELECT i.problem_id,i.focus_diagnosis_run_id AS origin
    FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id
    WHERE s.profile_id=1 AND i.session_id=requested_session AND i.position=requested_position
), diagnoses AS MATERIALIZED (
    SELECT * FROM diagnostic_follow_ups WHERE profile_id=1
), related AS (
    SELECT m.run_id,m.problem_id,m.topic,m.issue_key,coalesce(m.run_id=i.origin,false) AS origin,
           coalesce(d.schedule,'inactive') AS schedule,d.review_after,d.next_schedule_change,
           coalesce(d.accepted_variants,0) AS accepted_variants,coalesce(d.round_accepted,0) AS round_accepted,
           CASE WHEN m.run_id=i.origin THEN v.problem_id ELSE d.variant_problem_id END AS variant_problem_id,
           CASE WHEN m.run_id=i.origin THEN v.focus_skill ELSE d.variant_skill END AS variant_skill,
           CASE WHEN m.run_id=i.origin THEN v.outcome ELSE d.outcome END AS outcome
    FROM item i JOIN diagnostic_memory m ON m.profile_id=1
    LEFT JOIN diagnoses d ON d.run_id=m.run_id
    LEFT JOIN practice_follow_ups v ON v.focus_diagnosis_run_id=m.run_id
        AND v.session_id=requested_session AND v.position=requested_position
    WHERE m.run_id=i.origin OR (d.run_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM diagnostic_memory own WHERE own.profile_id=m.profile_id AND own.problem_id=i.problem_id
            AND own.topic=m.topic AND (own.skill_key=m.skill_key OR
                (own.skill_key IS NULL AND m.skill_key IS NULL AND own.issue_key=m.issue_key))
    ))
    ORDER BY origin DESC,(m.problem_id=i.problem_id) DESC,m.run_id DESC LIMIT 16
)
SELECT jsonb_build_object(
    'history',coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.origin DESC,x."runId" DESC),'[]'::jsonb),
    'queueReviewAfter',CASE WHEN bool_or(x.schedule='ready') THEN
        (SELECT extract(epoch FROM min(review_after)) FROM diagnoses WHERE schedule='spacing') END,
    'queueRefreshAt',extract(epoch FROM least(
        (SELECT min(next_schedule_change) FROM related),
        CASE WHEN bool_or(x.schedule='ready') THEN (SELECT min(next_schedule_change) FROM diagnoses) END
    ))
) FROM (
    SELECT d.topic,d.issue_key AS "issueKey",p.title AS "problem",p.contest_id AS "contest",
        choice.skill_label AS "skillLabel", variant_skill.label AS "variantSkillLabel",
        choice.choice_source AS "choiceSource",d.origin,
        p.problem_index AS "index",run.session_id::text AS "session",run.position,d.run_id AS "runId",
        coalesce(d.outcome,'unassigned') AS "variantStatus",d.accepted_variants AS "acceptedVariants",
        d.schedule,d.round_accepted AS "roundAccepted",
        CASE WHEN d.schedule='spacing' THEN extract(epoch FROM d.review_after) END AS "reviewAfter",
        choice.choice_source='manual' AS manual,
        CASE WHEN run.model_source IS NOT NULL AND run.model_name IS NOT NULL
             THEN jsonb_build_object('source',run.model_source,'name',run.model_name) END AS model,
        vp.contest_id AS "variantContest",vp.problem_index AS "variantIndex",vp.title AS "variantTitle"
    FROM related d
    JOIN practice_review_runs run ON run.id=d.run_id
    JOIN problems p ON p.id=d.problem_id
    JOIN diagnostic_choices choice ON choice.run_id=d.run_id
    LEFT JOIN practice_skills variant_skill ON variant_skill.skill_key=d.variant_skill
    LEFT JOIN problems vp ON vp.id=d.variant_problem_id
) x
$$;
