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

\ir sql/practice_topics.sql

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

-- Preserve the evidence used at selection time. Historical groups have no snapshot.
ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS recommendation jsonb;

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

-- Failures never replace official content or manual notes.
CREATE TABLE IF NOT EXISTS problem_statement_failures (
    problem_id bigint PRIMARY KEY REFERENCES problems (id) ON DELETE CASCADE,
    reason text NOT NULL,
    http_status integer,
    attempted_at timestamptz NOT NULL,
    retry_after timestamptz NOT NULL
);
-- A verified alternate copy lives only until the official page is recovered.
ALTER TABLE problem_statement_failures ADD COLUMN IF NOT EXISTS fallback jsonb;
ALTER TABLE problem_statement_failures ADD COLUMN IF NOT EXISTS mirror_issues jsonb;

-- Keep pre-upgrade caches usable, but never reuse them after a catalog rename.
ALTER TABLE problem_statement_cache ADD COLUMN IF NOT EXISTS catalog_title text;
ALTER TABLE problem_statement_failures ADD COLUMN IF NOT EXISTS catalog_title text;
UPDATE problem_statement_cache c SET catalog_title=p.title
FROM problems p WHERE c.problem_id=p.id AND c.catalog_title IS NULL;
UPDATE problem_statement_failures f SET catalog_title=p.title
FROM problems p WHERE f.problem_id=p.id AND f.catalog_title IS NULL;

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
ALTER TABLE practice_assist_runs DROP CONSTRAINT IF EXISTS practice_assist_runs_state_check;
ALTER TABLE practice_assist_runs ADD CONSTRAINT practice_assist_runs_state_check
    CHECK (state IN ('queued','running','done','failed','cancelled'));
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
    ADD COLUMN IF NOT EXISTS answer_start integer NOT NULL DEFAULT 0 CHECK (answer_start>=0),
    ADD COLUMN IF NOT EXISTS attempt_id bigint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cloud_sent_at timestamptz;

ALTER TABLE practice_reviews DROP CONSTRAINT IF EXISTS practice_reviews_state_check;
ALTER TABLE practice_reviews ADD CONSTRAINT practice_reviews_state_check
    CHECK (state IN ('queued','running','diagnosis','question','insufficient','failed','cancelled','cloud_unknown'));

\ir sql/review_queue.sql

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

-- 'confirmed' is an active target. Keep the source distinct from legacy user choices.
ALTER TABLE practice_review_runs
    ADD COLUMN IF NOT EXISTS focus_state text CHECK (focus_state IN ('pending','confirmed','dismissed')),
    ADD COLUMN IF NOT EXISTS automatic_focus boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS focus_revision integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS focus_updated_at timestamptz;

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

-- The learner's final choice can differ from both the model and the local suggestion.
CREATE OR REPLACE VIEW diagnostic_choices AS
SELECT m.run_id,m.profile_id,m.problem_id,m.topic,m.skill_key,k.label AS skill_label,
       CASE WHEN r.automatic_focus THEN 'automatic'
            WHEN r.focus_state IS NULL THEN 'legacy'
            WHEN r.decision->>'status'='insufficient' THEN 'manual'
            WHEN m.skill_key=r.decision->>'suggestedSkill' THEN 'suggested'
            WHEN m.topic IS DISTINCT FROM r.decision->>'topic' THEN 'changed'
            WHEN m.skill_key IS DISTINCT FROM nullif(r.decision->>'skillKey','') THEN 'changed'
            ELSE 'confirmed' END AS choice_source
FROM diagnostic_memory m JOIN practice_review_runs r ON r.id=m.run_id
LEFT JOIN practice_skills k ON k.skill_key=m.skill_key;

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

\ir sql/practice_attempts.sql

CREATE OR REPLACE VIEW practice_progress AS
SELECT i.session_id, i.position, i.problem_id, i.recommended_rating,
       i.recommended_tags, i.feedback, i.feedback_at, s.profile_id, s.period_start,
       s.recommended_at, s.ended_at, attempts.accepted_at,
       attempts.total, attempts.settled, attempts.last_attempt_at,
       timer.elapsed_seconds,
       s.ended_at IS NULL AND attempts.accepted_at IS NULL
           AND i.skipped_at IS NULL AND timer.is_running AS is_running,
       i.reflection, i.skipped_at, i.reminder_ack_at, i.focus_topic, i.focus_skill, i.coverage_topic,
       i.focus_diagnosis_run_id, attempts.pending
FROM practice_items i
JOIN practice_sessions s ON s.id = i.session_id
CROSS JOIN LATERAL practice_attempt_summary(s.profile_id,i.problem_id,s.recommended_at,
                                            coalesce(s.ended_at,statement_timestamp())) attempts
CROSS JOIN LATERAL (
    SELECT floor(COALESCE(sum(GREATEST(0, EXTRACT(EPOCH FROM
               LEAST(t.stopped_at, attempts.accepted_at, s.ended_at, statement_timestamp())
               - t.started_at))), 0))::bigint AS elapsed_seconds,
           COALESCE(bool_or(t.stopped_at IS NULL), false) AS is_running
    FROM practice_timer_segments t
    WHERE t.session_id = i.session_id AND t.item_position = i.position
) timer;

-- Keep polling for late verdicts on this group's submissions, but bound the
-- extra work if Codeforces never provides a final verdict.
CREATE OR REPLACE VIEW practice_sync_due AS
SELECT s.profile_id,s.id AS session_id
FROM practice_sessions s
WHERE s.ended_at IS NULL OR s.ended_at>CURRENT_TIMESTAMP-INTERVAL '10 minutes'
   OR (s.ended_at>CURRENT_TIMESTAMP-INTERVAL '1 hour' AND EXISTS (
       SELECT 1 FROM practice_progress i
       WHERE i.session_id=s.id AND i.pending>0
   ));

-- Group results and timers stop at ended_at. A follow-up can still be solved later.
-- Each submission belongs to only one targeted assignment of a given problem.
CREATE OR REPLACE VIEW practice_follow_ups AS
WITH targeted AS (
    SELECT s.profile_id,i.session_id,i.position,i.problem_id,s.recommended_at,s.ended_at,
           i.skipped_at,i.focus_diagnosis_run_id,
           coalesce(i.focus_skill,CASE WHEN i.position=1 THEN s.recommendation->'reinforcement'->>'skill' END) AS focus_skill,
           i.recommended_rating,
           coalesce(i.focus_topic,s.recommendation->'reinforcement'->>'topic') AS topic,
           i.focus_topic IS NULL AND i.focus_diagnosis_run_id IS NULL AS reinforcement,
           lead(s.recommended_at) OVER (
               PARTITION BY s.profile_id,i.problem_id ORDER BY s.recommended_at,s.id
           ) AS next_assignment
    FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id
    WHERE i.focus_topic IS NOT NULL OR i.focus_diagnosis_run_id IS NOT NULL
       OR (i.position=1 AND s.recommendation->'reinforcement'->>'topic' IS NOT NULL)
)
SELECT t.*,a.accepted_at,a.settled AS attempts,
       coalesce(a.accepted_at,t.skipped_at,a.last_activity_at) AS outcome_at,
       CASE WHEN a.accepted_at IS NOT NULL THEN 'accepted'
            WHEN a.pending>0 THEN 'judging'
            WHEN t.skipped_at IS NOT NULL THEN 'skipped'
            WHEN a.settled>=3 THEN 'blocked'
            WHEN a.settled>0 THEN 'attempted' ELSE 'assigned' END AS outcome,
       a.pending
FROM targeted t
CROSS JOIN LATERAL practice_attempt_summary(t.profile_id,t.problem_id,t.recommended_at,
    least(date_trunc('second',t.next_assignment),statement_timestamp())) a;

CREATE OR REPLACE VIEW diagnostic_variants AS
SELECT m.run_id, m.profile_id, m.problem_id AS origin_problem_id, m.topic, m.skill_key,
       CASE WHEN m.skill_key IS NULL THEN m.issue_key END AS topic_issue,
       v.session_id, v.position, v.problem_id AS variant_problem_id, v.focus_skill, v.recommended_at,
       v.outcome_at,v.outcome,v.recommended_rating,v.attempts,v.pending
FROM practice_follow_ups v JOIN diagnostic_memory m ON m.run_id=v.focus_diagnosis_run_id AND m.profile_id=v.profile_id;

-- Single eligibility rule for the model shortlist, previews, actual groups and coverage.
-- SKIPPED is not a user attempt. An unsettled verdict excludes the whole problem.
CREATE OR REPLACE FUNCTION practice_pool(who integer, period_date date, wanted text[], lo integer, hi integer)
RETURNS TABLE(id bigint, contest_id bigint, problem_index text, title text, rating integer,
              tags text[], tried boolean, repeated boolean, last_recommended bigint)
LANGUAGE sql STABLE AS $$
    SELECT p.id,p.contest_id,p.problem_index,p.title,p.rating,p.tags,
           EXISTS (SELECT 1 FROM submissions x WHERE x.profile_id=who AND x.problem_id=p.id
                   AND x.verdict IS DISTINCT FROM 'SKIPPED'),
           coalesce(r.repeated,false),coalesce(r.last_recommended,0)
    FROM problems p LEFT JOIN (
        SELECT i.problem_id,bool_or(s.period_start=period_date) AS repeated,
               floor(extract(epoch FROM max(s.recommended_at)))::bigint AS last_recommended
        FROM practice_items i JOIN practice_sessions s ON s.id=i.session_id
        WHERE s.profile_id=who GROUP BY i.problem_id
    ) r ON r.problem_id=p.id
    WHERE p.in_catalog AND p.rating BETWEEN greatest(lo,800) AND hi AND p.tags && wanted
      AND NOT EXISTS (SELECT 1 FROM submissions x WHERE x.profile_id=who AND x.problem_id=p.id
                      AND (x.verdict IS NULL OR x.verdict IN ('OK','TESTING')))
$$;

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
           bool_or(outcome IN ('assigned','attempted','judging') AND
               greatest(recommended_at,outcome_at)>=CURRENT_TIMESTAMP-INTERVAL '14 days') AS pending,
           jsonb_agg(DISTINCT variant_problem_id) AS previous_variants
    FROM variants GROUP BY owner
)
SELECT d.run_id,d.profile_id,d.problem_id,d.topic,d.issue_key,d.skill_key,d.topic_issue,
       d.session_id,d.position,d.completed_at,d.is_current,
       v.variant_problem_id,v.focus_skill AS variant_skill,v.outcome,v.outcome_at,
       coalesce(history.accepted_variants,0) AS accepted_variants,
       coalesce(history.previous_variants,'[]'::jsonb) AS previous_variants,
       coalesce(history.round_accepted,0) AS round_accepted,
       CASE WHEN NOT d.is_current THEN 'inactive'
            WHEN d.run_id<>d.owner THEN 'superseded'
            WHEN d.reviewing THEN 'reviewing'
            WHEN history.round_accepted>=2 THEN 'complete'
            WHEN greatest(d.completed_at,history.last_activity)<CURRENT_TIMESTAMP-INTERVAL '14 days' THEN 'expired'
            WHEN history.pending THEN 'pending'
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
            ELSE 'ready' END AS schedule,
       f.variant_problem_id AS feedback_problem_id,f.session_id AS feedback_session,
       f.position AS feedback_position,f.recommended_rating AS feedback_rating,
       f.attempts AS feedback_attempts,f.outcome AS feedback_outcome,
       f.recommended_at AS feedback_assigned,greatest(d.completed_at,history.last_activity) AS last_activity,
       history.last_success+INTERVAL '24 hours' AS review_after,
       f.pending AS feedback_pending
FROM rounds d LEFT JOIN latest v ON v.issue_id=d.run_id
LEFT JOIN feedback f ON f.owner=d.owner
LEFT JOIN history ON history.owner=d.owner;

\ir sql/learning_analytics.sql

COMMIT;
