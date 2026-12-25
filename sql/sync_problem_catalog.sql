-- The caller holds the profile lock. Keep problem IDs and historical references
-- intact, including when an item disappears and later returns to the catalog.
CREATE OR REPLACE FUNCTION sync_problem_catalog(payload jsonb)
RETURNS integer LANGUAGE sql AS $$
WITH incoming AS MATERIALIZED (
    SELECT DISTINCT ON (x."contestId",x.index)
           x."contestId" AS contest_id,x.index AS problem_index,x.name AS title,x.rating,
           ARRAY(SELECT DISTINCT tag FROM unnest(x.tags) tag ORDER BY tag) AS tags
    FROM jsonb_to_recordset(payload) AS x("contestId" bigint,index text,name text,rating integer,tags text[])
    WHERE x."contestId">0 AND x.index ~ '^[A-Za-z0-9]+$'
    ORDER BY x."contestId",x.index,x.name,x.rating,x.tags
), added AS (
    INSERT INTO problems(contest_id,problem_index,title,rating,tags)
    SELECT contest_id,problem_index,title,rating,tags
    FROM incoming i
    WHERE NOT EXISTS (SELECT 1 FROM problems p
                      WHERE (p.contest_id,p.problem_index)=(i.contest_id,i.problem_index))
), changed AS (
    UPDATE problems p SET title=i.title,rating=i.rating,tags=i.tags,in_catalog=true
    FROM incoming i
    WHERE (p.contest_id,p.problem_index)=(i.contest_id,i.problem_index)
      AND (NOT p.in_catalog OR (p.title,p.rating,p.tags) IS DISTINCT FROM (i.title,i.rating,i.tags))
), retired AS (
    UPDATE problems p SET in_catalog=false
    WHERE p.in_catalog AND EXISTS (SELECT 1 FROM incoming)
      AND NOT EXISTS (SELECT 1 FROM incoming i
                      WHERE (p.contest_id,p.problem_index)=(i.contest_id,i.problem_index))
)
SELECT count(*)::integer FROM incoming
$$;
