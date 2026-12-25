-- A single local workspace already polls the dashboard. Give it a small,
-- transactional change token instead of polling full histories in every tab.
-- No note, credential or model response is stored in this table.
CREATE TABLE IF NOT EXISTS review_activity (
    id smallint PRIMARY KEY CHECK (id=1),
    revision bigint NOT NULL DEFAULT 0
);
INSERT INTO review_activity(id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION mark_review_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE review_activity SET revision=revision+1 WHERE id=1;
    RETURN NULL;
END
$$;

-- Run after each statement so a schema replay can alter the table later in
-- the same transaction. Other connections see the token only after commit.
CREATE OR REPLACE TRIGGER review_task_changed
AFTER INSERT OR UPDATE OR DELETE ON practice_reviews
FOR EACH ROW EXECUTE FUNCTION mark_review_change();

CREATE OR REPLACE TRIGGER review_note_changed
AFTER UPDATE OF reflection ON practice_items
FOR EACH ROW WHEN (OLD.reflection IS DISTINCT FROM NEW.reflection)
EXECUTE FUNCTION mark_review_change();

CREATE INDEX IF NOT EXISTS practice_reviews_in_progress ON practice_reviews (state)
    WHERE state IN ('queued','running');
