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
    scope text NOT NULL CHECK (scope IN ('profile', 'rating', 'submissions', 'catalog')),
    status text NOT NULL DEFAULT 'idle'
        CHECK (status IN ('idle', 'running', 'ready', 'failed')),
    checkpoint jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(checkpoint) = 'object'),
    started_at timestamptz,
    last_success_at timestamptz,
    last_error text,
    PRIMARY KEY (profile_id, scope)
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

CREATE INDEX IF NOT EXISTS submissions_by_problem
    ON submissions (profile_id, problem_id, submitted_at, cf_submission_id);

CREATE INDEX IF NOT EXISTS submissions_accepted
    ON submissions (profile_id, problem_id, submitted_at, cf_submission_id)
    WHERE verdict = 'OK' AND problem_id IS NOT NULL;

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
    ADD COLUMN IF NOT EXISTS focus_topic text CHECK (focus_topic = ANY(recommended_tags));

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
       i.reflection, i.skipped_at, i.reminder_ack_at, i.focus_topic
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

COMMIT;
