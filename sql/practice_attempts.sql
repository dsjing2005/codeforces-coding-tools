-- A group stops counting at its end. A follow-up can continue until the next
-- assignment. Both windows stop at the first AC, including ties in one second.
CREATE OR REPLACE FUNCTION practice_attempt_summary(
    who smallint, problem bigint, assigned_at timestamptz, through_at timestamptz
) RETURNS TABLE(accepted_at timestamptz, total bigint, settled bigint, pending bigint,
                last_attempt_at timestamptz, last_activity_at timestamptz)
LANGUAGE sql STABLE AS $$
    WITH accepted AS (
        SELECT x.submitted_at, x.cf_submission_id
        FROM resolved_submissions x
        WHERE x.profile_id=who AND x.problem_id=problem AND x.verdict='OK'
          AND x.submitted_at>date_trunc('second',assigned_at) AND x.submitted_at<=through_at
        ORDER BY x.submitted_at,x.cf_submission_id LIMIT 1
    )
    SELECT min(x.submitted_at) FILTER (WHERE x.verdict='OK'), count(*),
           count(*) FILTER (WHERE x.verdict NOT IN ('TESTING','SKIPPED')),
           count(*) FILTER (WHERE x.verdict IS NULL OR x.verdict='TESTING'),
           max(x.submitted_at) FILTER (WHERE x.verdict NOT IN ('TESTING','SKIPPED')),
           max(x.submitted_at) FILTER (WHERE x.verdict IS DISTINCT FROM 'SKIPPED')
    FROM resolved_submissions x LEFT JOIN accepted a ON true
    WHERE x.profile_id=who AND x.problem_id=problem
      AND x.submitted_at>date_trunc('second',assigned_at) AND x.submitted_at<=through_at
      AND (a.cf_submission_id IS NULL OR
           (x.submitted_at,x.cf_submission_id)<=(a.submitted_at,a.cf_submission_id))
$$;
