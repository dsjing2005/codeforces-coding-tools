BEGIN;

CREATE TABLE IF NOT EXISTS profiles (
    id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    handle text NOT NULL CHECK (btrim(handle) <> ''),
    rating integer CHECK (rating >= 0),
    max_rating integer CHECK (max_rating >= 0),
    coverage_anchor date NOT NULL,
    bound_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sync_states (
    profile_id smallint NOT NULL REFERENCES profiles (id),
    scope text NOT NULL CHECK (scope IN ('profile', 'rating', 'submissions', 'sources', 'catalog')),
    status text NOT NULL DEFAULT 'idle'
        CHECK (status IN ('idle', 'running', 'ready', 'failed')),
    checkpoint jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(checkpoint) = 'object'),
    started_at timestamptz,
    last_success_at timestamptz,
    last_error text,
    PRIMARY KEY (profile_id, scope)
);

ALTER TABLE sync_states DROP CONSTRAINT IF EXISTS sync_states_scope_check;
ALTER TABLE sync_states ADD CONSTRAINT sync_states_scope_check
    CHECK (scope IN ('profile', 'rating', 'submissions', 'sources', 'catalog'));

CREATE TABLE IF NOT EXISTS source_authorizations (
    profile_id smallint PRIMARY KEY REFERENCES profiles (id),
    encrypted_credentials text NOT NULL
);

CREATE TABLE IF NOT EXISTS deepseek_authorization (
    id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    encrypted_key text NOT NULL
);

CREATE TABLE IF NOT EXISTS rating_changes (
    profile_id smallint NOT NULL REFERENCES profiles (id),
    contest_id bigint NOT NULL,
    contest_name text NOT NULL,
    rank integer NOT NULL CHECK (rank > 0),
    old_rating integer NOT NULL,
    new_rating integer NOT NULL,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (profile_id, contest_id)
);

CREATE INDEX IF NOT EXISTS rating_changes_recent
    ON rating_changes (profile_id, updated_at DESC, contest_id DESC);

CREATE TABLE IF NOT EXISTS problems (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    contest_id bigint NOT NULL,
    problem_index text NOT NULL CHECK (problem_index <> ''),
    title text NOT NULL,
    rating integer CHECK (rating >= 0),
    tags text[] NOT NULL DEFAULT '{}',
    in_catalog boolean NOT NULL DEFAULT true,
    UNIQUE (contest_id, problem_index)
);

CREATE TABLE IF NOT EXISTS practice_skills (
    skill_key text PRIMARY KEY,
    topic text NOT NULL,
    label text NOT NULL,
    criterion text NOT NULL
);

ALTER TABLE practice_skills
    ADD COLUMN IF NOT EXISTS exact_match_only boolean NOT NULL DEFAULT false;

-- Problem keys are from Codeforces. Marks can be loaded before the first catalog sync.
CREATE TABLE IF NOT EXISTS problem_skills (
    contest_id bigint NOT NULL,
    problem_index text NOT NULL,
    skill_key text NOT NULL REFERENCES practice_skills (skill_key),
    PRIMARY KEY (contest_id, problem_index, skill_key)
);

ALTER TABLE problem_skills
    ADD COLUMN IF NOT EXISTS rationale text,
    ADD COLUMN IF NOT EXISTS reference_url text CHECK (reference_url LIKE 'https://%'),
    ADD COLUMN IF NOT EXISTS practice_requirement text,
    ADD COLUMN IF NOT EXISTS common_mistake text;

\ir sql/skill_catalog.sql
\ir sql/pitfall_catalog.sql

CREATE OR REPLACE VIEW problem_skill_summary AS
SELECT m.contest_id,m.problem_index,array_agg(DISTINCT s.topic) AS topics,
       jsonb_agg(m.skill_key ORDER BY m.skill_key) AS skills
FROM problem_skills m JOIN practice_skills s USING (skill_key)
GROUP BY m.contest_id,m.problem_index;

CREATE OR REPLACE FUNCTION practice_primary_topic(tags text[], marked_topics text[])
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT topic
    FROM unnest(ARRAY['dp','graphs','dfs and similar','binary search','two pointers',
        'data structures','strings','number theory','combinatorics','greedy',
        'sortings','brute force','math','implementation']) WITH ORDINALITY AS priority(topic,rank)
    WHERE topic=ANY(tags)
    ORDER BY coalesce(topic=ANY(marked_topics),false) DESC,rank
    LIMIT 1
$$;

CREATE TABLE IF NOT EXISTS submissions (
    cf_submission_id bigint PRIMARY KEY,
    profile_id smallint NOT NULL REFERENCES profiles (id),
    cf_contest_id bigint,
    cf_problem_index text,
    cf_problemset_name text,
    problem_id bigint REFERENCES problems (id),
    submitted_at timestamptz NOT NULL,
    programming_language text NOT NULL,
    verdict text
);

CREATE INDEX IF NOT EXISTS submissions_recent
    ON submissions (profile_id, submitted_at DESC, cf_submission_id DESC);

-- Incremental sync looks for the oldest still-unsettled submission.
CREATE INDEX IF NOT EXISTS submissions_pending
    ON submissions (profile_id, cf_submission_id)
    WHERE verdict IS NULL OR verdict = 'TESTING';

CREATE INDEX IF NOT EXISTS submissions_by_problem
    ON submissions (profile_id, problem_id, submitted_at, cf_submission_id);

CREATE INDEX IF NOT EXISTS submissions_accepted
    ON submissions (profile_id, problem_id, submitted_at, cf_submission_id)
    WHERE verdict = 'OK' AND problem_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS submission_sources (
    cf_submission_id bigint PRIMARY KEY REFERENCES submissions (cf_submission_id),
    source_bytes bytea NOT NULL,
    fetched_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS coverage_periods (
    profile_id smallint NOT NULL REFERENCES profiles (id),
    starts_on date NOT NULL,
    ends_before date GENERATED ALWAYS AS (starts_on + 14) STORED,
    target_tags text[] NOT NULL CHECK (cardinality(target_tags) > 0),
    PRIMARY KEY (profile_id, starts_on)
);

CREATE TABLE IF NOT EXISTS practice_sessions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    profile_id smallint NOT NULL,
    period_start date NOT NULL,
    target_rating integer NOT NULL CHECK (target_rating >= 800),
    rule_version integer NOT NULL DEFAULT 1 CHECK (rule_version > 0),
    recommended_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    ended_at timestamptz CHECK (ended_at >= recommended_at),
    FOREIGN KEY (profile_id, period_start)
        REFERENCES coverage_periods (profile_id, starts_on)
);

CREATE UNIQUE INDEX IF NOT EXISTS practice_sessions_one_open
    ON practice_sessions (profile_id) WHERE ended_at IS NULL;

CREATE INDEX IF NOT EXISTS practice_sessions_by_period
    ON practice_sessions (profile_id, period_start, recommended_at);

CREATE INDEX IF NOT EXISTS practice_sessions_recent
    ON practice_sessions (profile_id, recommended_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS practice_items (
    session_id bigint NOT NULL REFERENCES practice_sessions (id),
    position smallint NOT NULL CHECK (position BETWEEN 1 AND 4),
    problem_id bigint NOT NULL REFERENCES problems (id),
    recommended_rating integer NOT NULL CHECK (recommended_rating >= 800),
    recommended_tags text[] NOT NULL CHECK (cardinality(recommended_tags) > 0),
    feedback text CHECK (feedback IN ('independent', 'hint', 'stuck', 'skipped')),
    feedback_at timestamptz,
    CHECK ((feedback IS NULL) = (feedback_at IS NULL)),
    PRIMARY KEY (session_id, position),
    UNIQUE (session_id, problem_id)
);

ALTER TABLE practice_items
    ADD COLUMN IF NOT EXISTS reflection text NOT NULL DEFAULT '' CHECK (char_length(reflection) <= 2000),
    ADD COLUMN IF NOT EXISTS skipped_at timestamptz,
    ADD COLUMN IF NOT EXISTS reminder_ack_at timestamptz,
    ADD COLUMN IF NOT EXISTS reflection_updated_at timestamptz,
    ADD COLUMN IF NOT EXISTS reflection_used_at timestamptz,
    ADD COLUMN IF NOT EXISTS focus_topic text;

ALTER TABLE practice_items
    ADD COLUMN IF NOT EXISTS focus_skill text REFERENCES practice_skills (skill_key)
        CHECK (focus_topic IS NOT NULL OR focus_skill IS NULL),
    ADD COLUMN IF NOT EXISTS coverage_topic text CHECK (coverage_topic = ANY(recommended_tags));

ALTER TABLE practice_items DROP CONSTRAINT IF EXISTS practice_items_focus_topic_check;
ALTER TABLE practice_items ADD CONSTRAINT practice_items_focus_topic_check
    CHECK (focus_topic IS NULL OR focus_topic = ANY(recommended_tags) OR focus_skill IS NOT NULL);

UPDATE practice_items i
SET coverage_topic=practice_primary_topic(i.recommended_tags,m.topics)
FROM problems p LEFT JOIN problem_skill_summary m USING (contest_id,problem_index)
WHERE i.problem_id=p.id AND i.coverage_topic IS NULL
  AND practice_primary_topic(i.recommended_tags,m.topics) IS NOT NULL;

UPDATE practice_items
SET reflection = CASE
        WHEN reflection <> '' THEN reflection
        WHEN feedback = 'independent' THEN '独立完成'
        WHEN feedback = 'hint' THEN '看过提示'
        WHEN feedback = 'stuck' THEN '卡住了'
        ELSE ''
    END,
    skipped_at = CASE WHEN feedback = 'skipped' THEN coalesce(skipped_at, feedback_at) ELSE skipped_at END,
    reflection_updated_at = CASE WHEN feedback <> 'skipped' THEN coalesce(reflection_updated_at, feedback_at)
                                 ELSE reflection_updated_at END,
    feedback = NULL,
    feedback_at = NULL
WHERE feedback IS NOT NULL;

UPDATE practice_items i SET reflection_updated_at = coalesce(s.ended_at, s.recommended_at)
FROM practice_sessions s
WHERE i.session_id = s.id AND i.reflection_updated_at IS NULL
  AND i.reflection ~ '[^[:space:]]';

CREATE INDEX IF NOT EXISTS practice_items_by_problem ON practice_items (problem_id, session_id);

CREATE UNIQUE INDEX IF NOT EXISTS practice_items_one_focus
    ON practice_items (session_id) WHERE focus_topic IS NOT NULL;

CREATE TABLE IF NOT EXISTS problem_statements (
    problem_id bigint PRIMARY KEY REFERENCES problems (id),
    statement text NOT NULL
);

CREATE TABLE IF NOT EXISTS problem_statement_cache (
    problem_id bigint PRIMARY KEY REFERENCES problems (id),
    sections jsonb NOT NULL CHECK (jsonb_typeof(sections) = 'object')
);

CREATE TABLE IF NOT EXISTS practice_assist_runs (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    session_id bigint NOT NULL,
    position smallint NOT NULL,
    request_key text NOT NULL,
    role text NOT NULL,
    level smallint NOT NULL,
    state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','failed')),
    model text NOT NULL,
    version text NOT NULL,
    source text NOT NULL,
    fingerprint text,
    params jsonb NOT NULL,
    metrics jsonb NOT NULL DEFAULT '{}',
    result jsonb,
    error text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    started_at timestamptz,
    finished_at timestamptz,
    CHECK ((role='hint' AND level BETWEEN 1 AND 3) OR (role='solver' AND level=0)),
    FOREIGN KEY (session_id,position) REFERENCES practice_items(session_id,position),
    UNIQUE (session_id,position,request_key)
);
ALTER TABLE practice_assist_runs ADD COLUMN IF NOT EXISTS cloud_sent_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS assist_active ON practice_assist_runs(session_id,position,level)
    WHERE state IN ('queued','running');
CREATE INDEX IF NOT EXISTS assist_recent ON practice_assist_runs(session_id,position,level,id DESC);

CREATE TABLE IF NOT EXISTS practice_reviews (
    session_id bigint NOT NULL,
    position smallint NOT NULL,
    state text NOT NULL CHECK (state IN ('queued','running','diagnosis','question','insufficient','failed')),
    answers jsonb NOT NULL DEFAULT '[]'::jsonb,
    result jsonb,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (session_id, position),
    FOREIGN KEY (session_id, position) REFERENCES practice_items (session_id, position)
);

ALTER TABLE practice_reviews
    ADD COLUMN IF NOT EXISTS model_source text CHECK (model_source IN ('local','deepseek')),
    ADD COLUMN IF NOT EXISTS model_name text,
    ADD COLUMN IF NOT EXISTS attempt_id bigint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cloud_sent_at timestamptz;

ALTER TABLE practice_reviews DROP CONSTRAINT IF EXISTS practice_reviews_state_check;
ALTER TABLE practice_reviews ADD CONSTRAINT practice_reviews_state_check
    CHECK (state IN ('queued','running','diagnosis','question','insufficient','failed','cancelled','cloud_unknown'));

-- Model-less pending work predates durable routing. Resuming it locally cannot incur a cloud charge.
UPDATE practice_reviews SET model_source='local',model_name='qwen-feedback'
WHERE state IN ('queued','running') AND (model_source IS NULL OR model_name IS NULL)
  AND cloud_sent_at IS NULL;

CREATE TABLE IF NOT EXISTS practice_review_runs (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    session_id bigint NOT NULL,
    position smallint NOT NULL,
    reflection text NOT NULL,
    perception jsonb NOT NULL,
    decision jsonb NOT NULL,
    completed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (session_id, position) REFERENCES practice_reviews (session_id, position)
);

ALTER TABLE practice_review_runs
    ADD COLUMN IF NOT EXISTS model_source text CHECK (model_source IN ('local','deepseek')),
    ADD COLUMN IF NOT EXISTS model_name text;

CREATE INDEX IF NOT EXISTS practice_review_runs_by_item
    ON practice_review_runs (session_id, position, id DESC);

CREATE TABLE IF NOT EXISTS diagnostic_memory (
    run_id bigint PRIMARY KEY REFERENCES practice_review_runs (id),
    profile_id smallint NOT NULL REFERENCES profiles (id),
    problem_id bigint NOT NULL REFERENCES problems (id),
    topic text NOT NULL,
    issue_key text NOT NULL,
    variant_session_id bigint,
    variant_position smallint,
    CHECK ((variant_session_id IS NULL) = (variant_position IS NULL)),
    FOREIGN KEY (variant_session_id, variant_position) REFERENCES practice_items (session_id, position)
);

ALTER TABLE diagnostic_memory
    ADD COLUMN IF NOT EXISTS skill_key text REFERENCES practice_skills (skill_key);

UPDATE diagnostic_memory m SET skill_key = 'binary_search_boundary_update'
FROM practice_review_runs r
WHERE r.id = m.run_id AND NOT (r.decision ? 'skillKey') AND m.skill_key IS NULL
  AND m.topic = 'binary search' AND m.issue_key = 'boundary_update';

CREATE INDEX IF NOT EXISTS diagnostic_memory_by_issue
    ON diagnostic_memory (profile_id, topic, issue_key, run_id DESC);

ALTER TABLE practice_items
    ADD COLUMN IF NOT EXISTS focus_diagnosis_run_id bigint REFERENCES diagnostic_memory (run_id);

-- Move legacy single-variant links onto the assigned items. Later assignments add new items.
UPDATE practice_items i SET focus_diagnosis_run_id=m.run_id
FROM diagnostic_memory m
WHERE i.session_id=m.variant_session_id AND i.position=m.variant_position
  AND i.focus_diagnosis_run_id IS NULL;

CREATE INDEX IF NOT EXISTS practice_items_focus_diagnosis
    ON practice_items (focus_diagnosis_run_id) WHERE focus_diagnosis_run_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS practice_timer_segments (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    session_id bigint NOT NULL,
    item_position smallint NOT NULL,
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    stopped_at timestamptz CHECK (stopped_at >= started_at),
    FOREIGN KEY (session_id, item_position)
        REFERENCES practice_items (session_id, position)
);

CREATE UNIQUE INDEX IF NOT EXISTS practice_timer_segments_one_open
    ON practice_timer_segments (session_id) WHERE stopped_at IS NULL;

CREATE INDEX IF NOT EXISTS practice_timer_segments_by_item
    ON practice_timer_segments (session_id, item_position, started_at);

CREATE OR REPLACE VIEW practice_progress AS
SELECT i.session_id, i.position, i.problem_id, i.recommended_rating,
       i.recommended_tags, i.feedback, i.feedback_at, s.profile_id, s.period_start,
       s.recommended_at, s.ended_at, accepted.submitted_at AS accepted_at,
       attempts.total, attempts.settled, attempts.last_attempt_at,
       timer.elapsed_seconds,
       s.ended_at IS NULL AND accepted.submitted_at IS NULL
           AND i.skipped_at IS NULL AND timer.is_running AS is_running,
       i.reflection, i.skipped_at, i.reminder_ack_at, i.focus_topic, i.focus_skill, i.coverage_topic,
       i.focus_diagnosis_run_id
FROM practice_items i
JOIN practice_sessions s ON s.id = i.session_id
LEFT JOIN LATERAL (
    SELECT x.submitted_at, x.cf_submission_id
    FROM submissions x
    WHERE x.profile_id = s.profile_id AND x.problem_id = i.problem_id
      AND x.verdict = 'OK'
      AND x.submitted_at > date_trunc('second', s.recommended_at)
      AND x.submitted_at <= COALESCE(s.ended_at, statement_timestamp())
    ORDER BY x.submitted_at, x.cf_submission_id
    LIMIT 1
) accepted ON true
CROSS JOIN LATERAL (
    SELECT count(*) AS total,
           count(*) FILTER (WHERE x.verdict IS NOT NULL AND x.verdict <> 'TESTING') AS settled,
           max(x.submitted_at) AS last_attempt_at
    FROM submissions x
    WHERE x.profile_id = s.profile_id AND x.problem_id = i.problem_id
      AND x.submitted_at > date_trunc('second', s.recommended_at)
      AND x.submitted_at <= COALESCE(s.ended_at, statement_timestamp())
      AND (accepted.cf_submission_id IS NULL OR
           (x.submitted_at, x.cf_submission_id) <=
           (accepted.submitted_at, accepted.cf_submission_id))
) attempts
CROSS JOIN LATERAL (
    SELECT floor(COALESCE(sum(GREATEST(0, EXTRACT(EPOCH FROM
               LEAST(t.stopped_at, accepted.submitted_at, s.ended_at, statement_timestamp())
               - t.started_at))), 0))::bigint AS elapsed_seconds,
           COALESCE(bool_or(t.stopped_at IS NULL), false) AS is_running
    FROM practice_timer_segments t
    WHERE t.session_id = i.session_id AND t.item_position = i.position
) timer;

CREATE OR REPLACE VIEW diagnostic_variants AS
SELECT m.run_id, m.profile_id, m.problem_id AS origin_problem_id, m.topic, m.skill_key,
       CASE WHEN m.skill_key IS NULL THEN m.issue_key END AS topic_issue,
       v.session_id, v.position, v.problem_id AS variant_problem_id, v.focus_skill, v.recommended_at,
       coalesce(v.accepted_at, v.skipped_at, v.last_attempt_at) AS outcome_at,
       CASE WHEN v.accepted_at IS NOT NULL THEN 'accepted'
            WHEN v.skipped_at IS NOT NULL THEN 'skipped'
            WHEN v.settled>=3 THEN 'blocked'
            WHEN v.total>0 THEN 'attempted' ELSE 'assigned' END AS outcome
FROM practice_progress v JOIN diagnostic_memory m ON m.run_id=v.focus_diagnosis_run_id AND m.profile_id=v.profile_id;

CREATE OR REPLACE VIEW diagnostic_follow_ups AS
WITH all_diagnoses AS (
    SELECT m.run_id,m.profile_id,m.problem_id,m.topic,m.issue_key,m.skill_key,
           CASE WHEN m.skill_key IS NULL THEN m.issue_key END AS topic_issue,
           r.session_id,r.position,r.completed_at,
           c.state IN ('diagnosis','queued','running','failed','cancelled','cloud_unknown')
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
)
SELECT d.*, v.variant_problem_id, v.focus_skill AS variant_skill, v.outcome, v.outcome_at,
       history.accepted_variants, history.previous_variants
FROM diagnoses d
LEFT JOIN LATERAL (
    SELECT v.variant_problem_id,v.focus_skill,v.outcome,v.outcome_at
    FROM diagnostic_variants v
    WHERE v.profile_id=d.profile_id AND v.origin_problem_id=d.problem_id AND v.topic=d.topic
      AND v.skill_key IS NOT DISTINCT FROM d.skill_key AND v.topic_issue IS NOT DISTINCT FROM d.topic_issue
    ORDER BY v.recommended_at DESC,v.session_id DESC,v.position DESC
    LIMIT 1
) v ON true
CROSS JOIN LATERAL (
    SELECT count(DISTINCT v.variant_problem_id) FILTER (
               WHERE v.focus_skill=d.skill_key AND v.outcome='accepted') AS accepted_variants,
           coalesce(jsonb_agg(DISTINCT v.variant_problem_id),'[]'::jsonb) AS previous_variants
    FROM diagnostic_variants v
    WHERE v.profile_id=d.profile_id
      AND (v.skill_key=d.skill_key OR (v.skill_key IS NULL AND d.skill_key IS NULL
           AND v.origin_problem_id=d.problem_id AND v.topic=d.topic AND v.topic_issue=d.topic_issue))
) history;

\ir sql/learning_analytics.sql

COMMIT;
