-- Keep imports immutable while the catalog catches up. A stored foreign key
-- takes precedence, and (contest_id,problem_index) is unique. The branches
-- are disjoint so a submission can never count twice during a backfill.
CREATE INDEX IF NOT EXISTS submissions_unlinked_key
    ON submissions (profile_id,cf_contest_id,cf_problem_index,submitted_at,cf_submission_id)
    WHERE problem_id IS NULL;

CREATE OR REPLACE VIEW resolved_submissions AS
SELECT x.cf_submission_id,x.profile_id,x.cf_contest_id,x.cf_problem_index,x.problem_id,
       x.submitted_at,x.programming_language,x.verdict
FROM submissions x WHERE x.problem_id IS NOT NULL
UNION ALL
SELECT x.cf_submission_id,x.profile_id,x.cf_contest_id,x.cf_problem_index,p.id,
       x.submitted_at,x.programming_language,x.verdict
FROM submissions x LEFT JOIN problems p
    ON p.contest_id=x.cf_contest_id AND p.problem_index=x.cf_problem_index
WHERE x.problem_id IS NULL;
