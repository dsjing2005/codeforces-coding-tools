-- Show the exact run behind each exercise. A later review of the same
-- problem may choose a different skill, and must not inherit its evidence.
CREATE OR REPLACE FUNCTION training_progress(requested bigint)
RETURNS jsonb LANGUAGE sql STABLE AS $$
WITH cases AS MATERIALIZED (
    SELECT c.run_id,c.profile_id,c.problem_id,c.topic,c.skill_key,c.skill_label,c.choice_source,
           coalesce(d.schedule,'inactive') AS schedule,d.next_schedule_change,r.completed_at,
           p.contest_id,p.problem_index,p.title,
           coalesce(d.schedule IN ('ready','reviewing','pending','spacing','reassess'),false) AS active
    FROM diagnostic_choices c
    JOIN practice_review_runs r ON r.id=c.run_id
    JOIN problems p ON p.id=c.problem_id
    LEFT JOIN diagnostic_follow_ups d ON d.run_id=c.run_id
    WHERE c.profile_id=1 AND (d.is_current OR EXISTS (
        SELECT 1 FROM practice_items i WHERE i.focus_diagnosis_run_id=c.run_id
    ))
), chosen AS (
    -- Never substitute another diagnosis for an explicit link that expired.
    SELECT * FROM cases WHERE coalesce(requested,0)=0 OR run_id=requested
    ORDER BY active DESC,completed_at DESC,run_id DESC LIMIT 1
), exercises AS (
    SELECT f.recommended_at,f.session_id,f.position,jsonb_build_object(
        'id',f.session_id::text,'position',f.position,'contest',f.contest_id,'index',f.problem_index,
        'title',f.title,'rating',f.recommended_rating,'day',(f.recommended_at AT TIME ZONE 'Asia/Shanghai')::date,
        'matched',coalesce(f.focus_skill=c.skill_key,false),
        'outcome',f.outcome,'attempts',f.attempts,'pending',f.pending,
        'late',f.late,'reassignedDay',(f.next_assignment AT TIME ZONE 'Asia/Shanghai')::date,
        'solvedDay',(f.accepted_at AT TIME ZONE 'Asia/Shanghai')::date,
        'skipped',f.skipped_at IS NOT NULL,
        'prior',EXISTS(SELECT 1 FROM resolved_submissions x WHERE x.profile_id=c.profile_id AND x.problem_id=f.problem_id
                      AND x.submitted_at<=date_trunc('second',f.recommended_at) AND x.verdict IS DISTINCT FROM 'SKIPPED'),
        'reason',f.reason,'task',f.task
    ) AS entry
    FROM chosen c JOIN practice_follow_up_details f ON f.focus_diagnosis_run_id=c.run_id AND f.profile_id=c.profile_id
), detail AS (
    SELECT jsonb_build_object(
        'run',c.run_id::text,'id',r.session_id::text,'position',r.position,'rating',i.recommended_rating,
        'choice',c.choice_source,'model',r.model_source,'summary',r.decision->>'summary',
        'reason',r.decision->>'skillReason','practice',r.decision->>'practice',
        'statement',CASE WHEN jsonb_typeof(r.perception#>'{truth,statement}')='object'
                       THEN coalesce(r.perception#>>'{truth,statement,source}','official')
                       WHEN coalesce(r.perception#>>'{userReport,knownStatement}','')<>'' THEN 'manual' END,
        'evidence',coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
            'ref',e->>'ref','submissionId',e->>'submissionId',
            'line',CASE WHEN jsonb_typeof(e->'line')='number' THEN e->'line' END,'source',e->>'source',
            'text',CASE WHEN e->>'source' IN ('reflection','answer') THEN left(e->>'quote',180) END
        )) ORDER BY n) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.decision->'evidence')='array'
            THEN r.decision->'evidence' END) WITH ORDINALITY ev(e,n)
            WHERE jsonb_typeof(e)='object' AND (e->>'ref' IS NOT NULL OR e->>'submissionId' IS NOT NULL
                OR e->>'source' IN ('reflection','answer'))),'[]'::jsonb),
        'timelineComplete',base.complete,
        'attempts',CASE WHEN base.complete THEN base.attempts ELSE 0 END,
        'pending',CASE WHEN base.complete THEN base.pending ELSE 0 END,
        'accepted',base.complete AND base.accepted,
        'exercises',coalesce((SELECT jsonb_agg(entry ORDER BY recommended_at,session_id,position)
                              FROM exercises),'[]'::jsonb)
    ) AS item
    FROM chosen c JOIN practice_review_runs r ON r.id=c.run_id
    JOIN practice_items i ON i.session_id=r.session_id AND i.position=r.position
    CROSS JOIN LATERAL (SELECT r.perception#>'{truth,submissions}' AS snapshot) material
    CROSS JOIN LATERAL (
        -- Freeze the baseline at diagnosis time. Solving the original later
        -- must not rewrite the starting point.
        -- A truncated timeline could otherwise turn a late AC into a first-try solve.
        SELECT coalesce(jsonb_typeof(snapshot->'timeline')='array',false)
               AND (snapshot->>'total' IS NULL OR snapshot->'total'=to_jsonb(count(*)))
               AND count(DISTINCT nullif(t->>'id','')) FILTER (WHERE jsonb_typeof(t->'id')='string')=count(*)
                   AS complete,
               count(*) FILTER (WHERE t->>'verdict' NOT IN ('SKIPPED','TESTING')) AS attempts,
               count(*) FILTER (WHERE t->>'verdict' IS NULL OR t->>'verdict'='TESTING') AS pending,
               coalesce(bool_or(t->>'verdict'='OK'),false) AS accepted
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(snapshot->'timeline')='array'
            THEN snapshot->'timeline' END) t
    ) base
)
SELECT jsonb_build_object('cases',coalesce((SELECT jsonb_agg(jsonb_build_object(
    'run',run_id::text,'topic',topic,'skill',skill_label,'contest',contest_id,'index',problem_index,
    'title',title,'schedule',schedule,'day',(completed_at AT TIME ZONE 'Asia/Shanghai')::date
) ORDER BY active DESC,completed_at DESC,run_id DESC) FROM cases),'[]'::jsonb),
    'refreshAt',(SELECT extract(epoch FROM min(next_schedule_change)) FROM cases),
    'detail',(SELECT item FROM detail))
$$;
