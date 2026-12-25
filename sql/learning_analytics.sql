-- Analytics and the paged backlog use the same problem keys and valid verdicts.
-- Keep unresolved rows for ordering only. NULL is an unknown outcome, not a failure.
CREATE OR REPLACE VIEW learning_submissions AS
SELECT coalesce(p.contest_id,x.cf_contest_id) AS contest,
       coalesce(p.problem_index,x.cf_problem_index) AS idx, x.problem_id,
       x.submitted_at, x.cf_submission_id, x.verdict, nullif(x.verdict,'TESTING')='OK' AS ac,
       (x.submitted_at AT TIME ZONE 'Asia/Shanghai')::date AS day
FROM resolved_submissions x LEFT JOIN problems p ON p.id=x.problem_id
WHERE x.profile_id=1 AND x.verdict IS DISTINCT FROM 'SKIPPED'
  AND (x.problem_id IS NOT NULL OR (x.cf_contest_id IS NOT NULL AND x.cf_problem_index IS NOT NULL));

CREATE OR REPLACE VIEW learning_attempts AS
SELECT * FROM learning_submissions WHERE ac IS NOT NULL;

-- Resolve the full history before filtering on metadata, including submissions
-- that only have a Codeforces key. Break timestamp ties with the submission ID.
CREATE OR REPLACE VIEW learning_outcomes AS
SELECT contest,idx,max(problem_id) AS pid,
       min(day) FILTER (WHERE ac IS NOT NULL) AS first_day,
       max(submitted_at) FILTER (WHERE ac IS NOT NULL) AS last_attempt,count(ac) AS attempts,
       (array_agg(ac ORDER BY submitted_at,cf_submission_id))[1] AS first_ac,
       min(submitted_at) FILTER (WHERE ac) AS solved,
       (array_agg(verdict ORDER BY submitted_at DESC,cf_submission_id DESC) FILTER (WHERE ac IS NOT NULL))[1] AS verdict,
       count(*) FILTER (WHERE ac IS NULL) AS pending
FROM learning_submissions s GROUP BY contest,idx HAVING count(ac)>0;

-- A single on-demand snapshot. No source code or individual submissions leave the database.
CREATE OR REPLACE VIEW learning_analytics AS
WITH calendar AS (
    SELECT (statement_timestamp() AT TIME ZONE 'Asia/Shanghai')::date AS today,
           (SELECT rating FROM profiles WHERE id=1) AS rating
), attempts AS (
    SELECT contest,idx,day FROM learning_attempts
    WHERE submitted_at>=(SELECT (today-179)::timestamp AT TIME ZONE 'Asia/Shanghai' FROM calendar)
), timed AS (
    SELECT problem_id,accepted_at,max(elapsed_seconds) AS seconds
    FROM practice_progress
    WHERE profile_id=1 AND accepted_at IS NOT NULL AND elapsed_seconds>0
    GROUP BY problem_id,accepted_at
), facts AS (
    SELECT o.*,o.solved IS NOT NULL AS ac,p.rating AS difficulty,p.tags,p.title,t.seconds,
           (o.solved AT TIME ZONE 'Asia/Shanghai')::date AS solved_day
    FROM learning_outcomes o LEFT JOIN problems p ON p.id=o.pid
    LEFT JOIN timed t ON t.problem_id=o.pid AND t.accepted_at=o.solved
), topic_samples AS (
    SELECT tag,ac,first_ac,first_day,seconds,difficulty,contest,idx,title,attempts,pending,last_attempt,
           CASE WHEN first_ac IS NULL THEN 0 WHEN first_day>today-90 THEN 1.5 ELSE 1 END AS weight,
           55*ac::int + 35*first_ac::int +
           coalesce(10*1800.0/(1800+seconds),5) +
           CASE WHEN difficulty IS NULL OR rating IS NULL THEN 0
                ELSE greatest(-15,least(15,(difficulty-rating)/40.0)) END AS points
    FROM facts CROSS JOIN calendar
    CROSS JOIN LATERAL (SELECT DISTINCT unnest(tags) AS tag) topics
    WHERE tag=ANY(practice_topics())
), unsolved AS (
    SELECT tag,contest,idx,title,difficulty,attempts,pending,
           (last_attempt AT TIME ZONE 'Asia/Shanghai')::date AS day,
           row_number() OVER (PARTITION BY tag ORDER BY last_attempt DESC,contest,idx) AS recency
    FROM topic_samples WHERE NOT ac
), practice_links AS (
    SELECT tag,jsonb_agg(jsonb_build_object(
        'contest',contest,'index',idx,'title',title,'difficulty',difficulty,
        'attempts',attempts,'pending',pending,'day',day) ORDER BY recency) AS problems
    FROM unsolved WHERE recency<=3 GROUP BY tag
), latest_follow_ups AS (
    -- Keep the latest targeted record even if a later ordinary slot closed it.
    SELECT DISTINCT ON (f.problem_id) f.*
    FROM practice_follow_up_details f CROSS JOIN calendar
    WHERE f.profile_id=1 AND f.recommended_at>=((today-89)::timestamp AT TIME ZONE 'Asia/Shanghai')
    ORDER BY f.problem_id,f.recommended_at DESC,f.session_id DESC,f.position DESC
), follow_ups AS (
    SELECT f.session_id,f.position,f.recommended_at,jsonb_build_object(
        'id',f.session_id::text,'position',f.position,'contest',f.contest_id,'index',f.problem_index,
        'title',f.title,'difficulty',f.recommended_rating,'topic',f.topic,'skill',f.skill_label,
        'run',f.focus_diagnosis_run_id::text,
        'reinforcement',f.reinforcement,'attempts',f.attempts,'pending',f.pending,
        'retry',f.retry,'reassignedDay',(f.next_assignment AT TIME ZONE 'Asia/Shanghai')::date,
        'day',(f.recommended_at AT TIME ZONE 'Asia/Shanghai')::date,
        'solvedDay',(f.accepted_at AT TIME ZONE 'Asia/Shanghai')::date,
        'state',CASE WHEN f.late THEN 'late' ELSE f.outcome END,
        'origin',CASE WHEN r.id IS NOT NULL THEN jsonb_build_object(
            'id',r.session_id::text,'position',r.position)
            WHEN f.retry THEN jsonb_build_object(
            'id',s.recommendation->'feedback'->>'session','position',s.recommendation->'feedback'->'position') END
    ) AS entry
    FROM latest_follow_ups f
    JOIN practice_sessions s ON s.id=f.session_id
    LEFT JOIN practice_review_runs r ON r.id=f.focus_diagnosis_run_id
), skill_windows AS (
    -- Cohorts are fixed by the first settled attempt. A later AC updates
    -- that cohort, never the first-try rate of the week in which it arrived.
    SELECT tag,CASE WHEN first_day>today-span THEN 'recent' ELSE 'prior' END || span AS period,
           count(*) AS total,count(*) FILTER (WHERE ac) AS solved,
           count(*) FILTER (WHERE first_ac) AS first,count(first_ac) AS "firstKnown",
           count(*) FILTER (WHERE ac AND NOT first_ac) AS "afterRetry",
           round(avg(difficulty)) AS difficulty
    FROM topic_samples CROSS JOIN calendar CROSS JOIN (VALUES (30),(90)) periods(span)
    WHERE first_day>today-2*span AND first_day<=today
    GROUP BY tag,period
), skill_history AS (
    SELECT tag,jsonb_object_agg(period,to_jsonb(w)-'tag'-'period') AS windows
    FROM skill_windows w GROUP BY tag
), skill_totals AS (
    SELECT tag,count(*) AS total,count(*) FILTER (WHERE ac) AS solved,
           count(*) FILTER (WHERE first_ac) AS first,count(first_ac) AS "firstKnown",round(avg(difficulty)) AS difficulty,
           count(*) FILTER (WHERE ac AND NOT first_ac) AS "afterRetry",
           count(seconds) AS timed,round(avg(seconds)) AS seconds,
           round((sum(weight*greatest(0,least(100,points)))+250)/(sum(weight)+5)) AS score
    FROM topic_samples GROUP BY tag
), skills AS (
    SELECT t.*,coalesce(h.windows,'{}'::jsonb) AS windows
    FROM skill_totals t LEFT JOIN skill_history h USING(tag)
), weeks AS (
    SELECT date_trunc('week',today::timestamp)::date-7*i AS start
    FROM calendar,generate_series(0,11) i
), weekly AS (
    SELECT start,coalesce(total,0) AS total,rate,seconds
    FROM weeks
    LEFT JOIN (
        SELECT date_trunc('week',day::timestamp)::date AS start,count(DISTINCT (contest,idx)) AS total
        FROM attempts WHERE day >= (SELECT min(start) FROM weeks) GROUP BY 1
    ) volume USING(start)
    LEFT JOIN (
        SELECT date_trunc('week',first_day::timestamp)::date AS start,round(100*avg(first_ac::int),1) AS rate
        FROM facts WHERE first_day >= (SELECT min(start) FROM weeks) GROUP BY 1
    ) accuracy USING(start)
    LEFT JOIN (
        SELECT date_trunc('week',solved_day::timestamp)::date AS start,round(avg(seconds)) AS seconds
        FROM facts WHERE solved_day >= (SELECT min(start) FROM weeks) GROUP BY 1
    ) duration USING(start)
), activity AS (
    SELECT day,count(DISTINCT (contest,idx)) AS total FROM attempts,calendar
    WHERE day>today-180 GROUP BY day
), first_attempts AS (
    SELECT first_day AS day,count(*) AS started,count(*) FILTER (WHERE first_ac) AS first,
           count(first_ac) AS known
    FROM facts,calendar WHERE first_day>today-180 GROUP BY first_day
), first_solves AS (
    SELECT solved_day AS day,count(*) AS solved
    FROM facts,calendar WHERE solved_day>today-180 GROUP BY solved_day
), daily AS (
    SELECT day,coalesce(total,0) AS total,coalesce(started,0) AS started,
           coalesce(first,0) AS first,coalesce(known,0) AS "firstKnown",coalesce(solved,0) AS solved
    FROM (SELECT today-i AS day FROM calendar CROSS JOIN generate_series(0,179) i) dates
    LEFT JOIN activity USING(day)
    LEFT JOIN first_attempts USING(day)
    LEFT JOIN first_solves USING(day)
), bands AS (
    SELECT difficulty/200*200 AS low,count(*) AS total,count(*) FILTER (WHERE ac) AS solved
    FROM facts GROUP BY 1
)
SELECT jsonb_build_object(
    'rating',rating,'total',count(contest),'solved',count(*) FILTER (WHERE ac),
    'first',count(*) FILTER (WHERE first_ac),'firstKnown',count(first_ac),
    'timed',count(seconds),'seconds',round(avg(seconds)),
    'skills',coalesce((SELECT jsonb_agg(skills) FROM skills),'[]'::jsonb),
    'practiceLinks',coalesce((SELECT jsonb_object_agg(tag,problems) FROM practice_links),'{}'::jsonb),
    'followUps',coalesce((SELECT jsonb_agg(entry ORDER BY recommended_at DESC,session_id DESC,position)
                          FROM follow_ups),'[]'::jsonb),
    'weeks',(SELECT jsonb_agg(weekly ORDER BY start) FROM weekly),
    'days',(SELECT jsonb_agg(daily ORDER BY day) FROM daily,calendar WHERE day>today-30),
    'earlierDays',(SELECT jsonb_agg(daily ORDER BY day) FROM daily,calendar WHERE day<=today-30),
    'bands',coalesce((SELECT jsonb_agg(bands ORDER BY low) FROM bands),'[]'::jsonb),
    'ratings',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'day',(updated_at AT TIME ZONE 'Asia/Shanghai')::date,'value',new_rating,'name',contest_name)
        ORDER BY updated_at,contest_id) FROM rating_changes WHERE profile_id=1),'[]'::jsonb)
) AS report
FROM calendar LEFT JOIN facts ON true GROUP BY rating;
