-- Only loaded into the disposable cluster created by Test-Backlog.ps1.
BEGIN;
-- Two distinct blocked problems are required to trigger recent skill practice.
-- Catch catalog changes that make this impossible before rating filters even run.
DO $$
DECLARE missing text;
BEGIN
    SELECT string_agg(skill_key, ', ' ORDER BY skill_key) INTO missing
    FROM practice_skills s WHERE (
        SELECT count(*) FROM problem_skill_summary m
        WHERE m.skills=jsonb_build_array(s.skill_key)
    ) < 2;
    IF missing IS NOT NULL THEN
        RAISE EXCEPTION 'Fewer than two single-skill problems for %', missing;
    END IF;
END $$;

-- Raw problem keys, duplicate tags, cohort boundaries and pending first verdicts.
-- All rows are rolled back before the regular review fixtures.
INSERT INTO problems(contest_id,problem_index,title,rating,tags)
SELECT 99998, i::text, 'Profile sample', 1200, ARRAY['geometry','geometry']
FROM generate_series(1,9) i;
INSERT INTO submissions(cf_submission_id,profile_id,cf_contest_id,cf_problem_index,
                        submitted_at,programming_language,verdict)
SELECT 8100+seq,1,99998,idx::text,
       (((now() AT TIME ZONE 'Asia/Shanghai')::date-age)::timestamp AT TIME ZONE 'Asia/Shanghai'),'C++',verdict
FROM (VALUES (1,1,0,'TESTING'),(2,1,0,'OK'),(3,2,29,'WRONG_ANSWER'),(4,2,1,'OK'),
             (5,3,30,'OK'),(6,4,59,'WRONG_ANSWER'),(7,5,60,'OK'),(8,6,89,'OK'),
             (9,7,90,'OK'),(10,8,179,'OK'),(11,9,180,'OK'),(12,1,1,'SKIPPED')) v(seq,idx,age,verdict);
DO $$
DECLARE skill jsonb;
BEGIN
    SELECT s INTO STRICT skill FROM learning_analytics,
        jsonb_array_elements(report->'skills') s WHERE s->>'tag'='geometry';
    IF NOT (skill @> '{"total":9,"solved":8,"first":6,"firstKnown":8,"afterRetry":1,
        "windows":{"recent30":{"total":2,"first":0,"firstKnown":1,"solved":2,"afterRetry":1},
                   "prior30":{"total":2,"first":1,"solved":1},
                   "recent90":{"total":6,"first":3,"solved":5},
                   "prior90":{"total":2,"first":2}}}') THEN
        RAISE EXCEPTION 'Incorrect skill history %',skill;
    END IF;
    UPDATE submissions SET verdict='WRONG_ANSWER' WHERE cf_submission_id=8101;
    SELECT s INTO STRICT skill FROM learning_analytics,
        jsonb_array_elements(report->'skills') s WHERE s->>'tag'='geometry';
    IF NOT (skill @> '{"windows":{"recent30":{"firstKnown":2,"afterRetry":2,"first":0}}}') THEN
        RAISE EXCEPTION 'Delayed first verdict lost %',skill;
    END IF;
END $$;

INSERT INTO problems(contest_id,problem_index,title,rating,tags)
SELECT 99999, i::text, 'Pool eligibility', 1200, ARRAY['math'] FROM generate_series(1,6) i;
INSERT INTO submissions(cf_submission_id,profile_id,problem_id,submitted_at,programming_language,verdict)
SELECT 8000+i,1,p.id,now(),'C++',verdict
FROM (VALUES (1,'TESTING'),(2,NULL),(3,'OK'),(4,'SKIPPED'),(5,'WRONG_ANSWER')) AS x(i,verdict)
JOIN problems p ON p.contest_id=99999 AND p.problem_index=i::text;
DO $$
BEGIN
    IF (SELECT array_agg(problem_index || '/' || tried::text ORDER BY problem_index)
        FROM practice_pool(1,current_date,ARRAY['math'],1100,1300)
        WHERE contest_id=99999) IS DISTINCT FROM ARRAY['4/false','5/true','6/false'] THEN
        RAISE EXCEPTION 'Incorrect eligibility or attempt classification in practice_pool';
    END IF;
    UPDATE submissions x SET problem_id=NULL,cf_contest_id=p.contest_id,cf_problem_index=p.problem_index
    FROM problems p WHERE p.id=x.problem_id AND p.contest_id=99999;
    IF (SELECT array_agg(problem_index || '/' || tried::text ORDER BY problem_index)
        FROM practice_pool(1,current_date,ARRAY['math'],1100,1300)
        WHERE contest_id=99999) IS DISTINCT FROM ARRAY['4/false','5/true','6/false'] THEN
        RAISE EXCEPTION 'Raw Codeforces keys changed pool eligibility';
    END IF;
END $$;
ROLLBACK;

INSERT INTO problems(contest_id,problem_index,title,rating,tags) VALUES
    (474,'B','Worms',1200,ARRAY['binary search']),
    (706,'B','Interesting drink',1200,ARRAY['binary search']),
    (600,'B','Queries about less or equal elements',1300,ARRAY['binary search']),
    (1850,'E','Cardboard for Pictures',1100,ARRAY['binary search']),
    (1742,'E','Scuza',1300,ARRAY['binary search']),
    (1878,'E','Iva and Pav',1300,ARRAY['binary search']),
    (90002,'A','Other A',1200,ARRAY['math']),
    (90002,'B','Other B',1200,ARRAY['graphs']),
    (90002,'C','Other C',1200,ARRAY['trees']),
    (90002,'D','Other D',1200,ARRAY['greedy']),
    (90001,'A','First AC',1200,ARRAY['math']),
    (90001,'B','Unknown source',1200,ARRAY['math']),
    (90001,'C','Unsolved',1200,ARRAY['math']);
INSERT INTO problems(contest_id,problem_index,title,rating,tags)
SELECT 90002,chr(68+i),'Other '||i,1200,ARRAY['greedy'] FROM generate_series(1,12) i;
-- Distinct annotations make a stale or incorrectly joined preview visible.
UPDATE problem_skills SET common_mistake='fixture-' || contest_id
WHERE contest_id IN (706,600) AND problem_index='B' AND skill_key='binary_search_boundary_update';
INSERT INTO coverage_periods(profile_id,starts_on,target_tags)
VALUES (1,current_date,ARRAY['binary search','math','dp']);
INSERT INTO practice_sessions(profile_id,period_start,target_rating,recommended_at,ended_at)
VALUES (1,current_date,1200,now()-interval '1 hour',now()-interval '30 minutes');
INSERT INTO practice_items(session_id,position,problem_id,recommended_rating,recommended_tags)
SELECT 1,row_number() OVER (ORDER BY contest_id,problem_index),id,rating,tags
FROM problems WHERE contest_id IN (474,90001);
INSERT INTO problem_statement_cache(problem_id,catalog_title,sections)
SELECT id,title,jsonb_build_object('description',repeat('Example. ',200)||'END OF STATEMENT',
    'input','1 <= n <= 100000','output','Index','examples','[]'::jsonb,'url','https://codeforces.com')
FROM problems WHERE contest_id<>90001;
INSERT INTO submissions(cf_submission_id,profile_id,problem_id,submitted_at,programming_language,verdict)
SELECT x.sid,1,i.problem_id,now()-interval '45 minutes','GNU C++17',x.verdict
FROM (VALUES (4999,1,'SKIPPED'),(5001,1,'WRONG_ANSWER'),(5002,1,'OK'),(5003,1,'OK'),(5004,2,'OK'),
             (5005,3,'OK'),(5006,4,'WRONG_ANSWER')) x(sid,pos,verdict)
JOIN practice_items i ON i.position=x.pos;
-- Force review citations, source access and the timeline to span both key formats.
UPDATE submissions SET problem_id=NULL,cf_contest_id=474,cf_problem_index='B' WHERE cf_submission_id=5001;
INSERT INTO submission_sources(cf_submission_id,source_bytes) VALUES
    (5001,convert_to('if (ok) r = mid - 1;', 'UTF8')),
    (5002,convert_to(E'if (ok) r = mid;\nelse l = mid + 1;', 'UTF8')),
    (5003,convert_to('LATER SUBMISSION', 'UTF8')),
    (5004,convert_to(E'int main() {\n  int n = 1;\n  return n - 1;\n}', 'UTF8')),
    (5006,convert_to(repeat(E'// before\r\n',24) || E'  if (ok) r = mid - 1;\r\n' ||
                     repeat(E'// after\r\n',18), 'UTF8'));

-- A schema replay must preserve captured text and leave sent jobs for recovery.
BEGIN;
INSERT INTO problem_statements(problem_id,statement)
SELECT problem_id,'shared' FROM practice_items WHERE session_id=1;
INSERT INTO practice_reviews(session_id,position,state,model_source,model_name,pending_statement,cloud_sent_at)
VALUES (1,1,'queued','deepseek','deepseek-flash',NULL,NULL),
       (1,2,'running','deepseek','deepseek-flash',NULL,now()),
       (1,3,'queued',NULL,NULL,NULL,NULL),
       (1,4,'queued','deepseek','deepseek-flash','',NULL);
\ir ../sql/review_queue.sql
UPDATE problem_statements SET statement='changed';
\ir ../sql/review_queue.sql
DO $$
BEGIN
    IF (SELECT array_agg(state ORDER BY position) FROM practice_reviews WHERE session_id=1)
         IS DISTINCT FROM ARRAY['cancelled','running','queued','queued']
       OR (SELECT array_agg(pending_statement ORDER BY position) FROM practice_reviews WHERE session_id=1)
         IS DISTINCT FROM ARRAY[NULL,NULL,'shared','']
       OR NOT EXISTS (SELECT 1 FROM practice_reviews WHERE session_id=1 AND position=3 AND model_source='local') THEN
        RAISE EXCEPTION 'Review snapshot migration changed a queued input or a sent job';
    END IF;
END $$;
ROLLBACK;

-- A group ended 30 minutes ago. Only its still-pending attempts should extend polling.
BEGIN;
INSERT INTO submissions(cf_submission_id,profile_id,problem_id,submitted_at,programming_language,verdict)
SELECT sid,1,i.problem_id,now()-interval '40 minutes','C++',verdict
FROM (VALUES (5100,'SKIPPED'),(5101,'TESTING'),(5102,NULL)) x(sid,verdict)
JOIN practice_items i ON i.session_id=1 AND i.position=4;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM practice_progress WHERE session_id=1 AND position=4
                   AND total=4 AND settled=1 AND pending=2)
       OR NOT EXISTS (SELECT 1 FROM practice_sync_due WHERE session_id=1) THEN
        RAISE EXCEPTION 'Pending and settled submission counts or late sync failed';
    END IF;
    UPDATE submissions SET verdict='WRONG_ANSWER' WHERE cf_submission_id IN (5101,5102);
    IF EXISTS (SELECT 1 FROM practice_sync_due WHERE session_id=1) THEN
        RAISE EXCEPTION 'Polling continued after pending verdicts settled';
    END IF;
END $$;
ROLLBACK;

-- Same timestamp, distinct IDs. The AC is real, but we cannot call it a
-- first-try solve until both earlier verdicts arrive. Ignore the later one.
BEGIN;
UPDATE practice_items SET focus_topic='math' WHERE session_id=1 AND position=2;
INSERT INTO submissions(cf_submission_id,profile_id,problem_id,submitted_at,programming_language,verdict)
SELECT v.sid,1,x.problem_id,x.submitted_at,'C++',v.verdict FROM submissions x
CROSS JOIN (VALUES (4997,'TESTING'),(4998,NULL),(5007,'TESTING')) v(sid,verdict)
WHERE x.cf_submission_id=5004;
DO $$
DECLARE snapshot jsonb;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM practice_progress WHERE session_id=1 AND position=2
                   AND pending=2 AND settled=1 AND accepted_at IS NOT NULL)
       OR NOT EXISTS (SELECT 1 FROM practice_follow_ups WHERE session_id=1 AND position=2
                      AND pending=2 AND attempts=1 AND outcome='accepted')
       OR NOT EXISTS (SELECT 1 FROM practice_sync_due WHERE session_id=1)
       OR NOT EXISTS (SELECT 1 FROM learning_outcomes WHERE contest=90001 AND idx='A'
                      AND first_ac IS NULL AND solved IS NOT NULL AND attempts=1 AND verdict='OK') THEN
        RAISE EXCEPTION 'Pre-AC pending verdicts were lost or counted as failures';
    END IF;
    SELECT report INTO snapshot FROM learning_analytics;
    IF (snapshot->>'firstKnown')::int <> (snapshot->>'total')::int - 1
       OR (snapshot#>>'{followUps,0,pending}')::int IS DISTINCT FROM 2
       OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(snapshot->'skills') s
                      WHERE s->>'tag'='math' AND (s->>'firstKnown')::int=(s->>'total')::int-1) THEN
        RAISE EXCEPTION 'Analytics treated an unconfirmed first submission as settled';
    END IF;
    UPDATE submissions SET verdict='SKIPPED' WHERE cf_submission_id IN (4997,4998);
    IF EXISTS (SELECT 1 FROM practice_sync_due WHERE session_id=1)
       OR NOT EXISTS (SELECT 1 FROM learning_outcomes WHERE contest=90001 AND idx='A' AND first_ac)
       OR NOT EXISTS (SELECT 1 FROM practice_follow_ups WHERE session_id=1 AND position=2
                      AND pending=0 AND attempts=1 AND outcome='accepted') THEN
        RAISE EXCEPTION 'Post-AC pending verdict or skipped rows changed first-try status';
    END IF;
    UPDATE submissions SET verdict='WRONG_ANSWER' WHERE cf_submission_id=4998;
    IF NOT EXISTS (SELECT 1 FROM learning_outcomes WHERE contest=90001 AND idx='A'
                   AND NOT first_ac AND solved IS NOT NULL AND attempts=2)
       OR NOT EXISTS (SELECT 1 FROM practice_follow_ups WHERE session_id=1 AND position=2
                      AND pending=0 AND attempts=2 AND outcome='accepted') THEN
        RAISE EXCEPTION 'Late WA did not correct first-try status';
    END IF;
END $$;
ROLLBACK;
