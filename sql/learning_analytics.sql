-- A single on-demand snapshot. No source code or individual submissions leave the database.
CREATE OR REPLACE VIEW learning_analytics AS
WITH calendar AS (
    SELECT (statement_timestamp() AT TIME ZONE 'Asia/Shanghai')::date AS today,
           (SELECT rating FROM profiles WHERE id=1) AS rating
), attempts AS (
    SELECT coalesce(p.contest_id,x.cf_contest_id) AS contest,
           coalesce(p.problem_index,x.cf_problem_index) AS idx, x.problem_id,
           x.submitted_at, x.cf_submission_id, x.verdict='OK' AS ac,
           (x.submitted_at AT TIME ZONE 'Asia/Shanghai')::date AS day
    FROM submissions x LEFT JOIN problems p ON p.id=x.problem_id
    WHERE x.profile_id=1 AND x.verdict NOT IN ('TESTING','SKIPPED')
      AND (x.problem_id IS NOT NULL OR (x.cf_contest_id IS NOT NULL AND x.cf_problem_index IS NOT NULL))
), outcomes AS (
    SELECT contest,idx,max(problem_id) AS pid,min(day) AS first_day,
           (array_agg(ac ORDER BY submitted_at,cf_submission_id))[1] AS first_ac,
           min(submitted_at) FILTER (WHERE ac) AS solved
    FROM attempts GROUP BY contest,idx
), timed AS (
    SELECT problem_id,accepted_at,max(elapsed_seconds) AS seconds
    FROM practice_progress
    WHERE profile_id=1 AND accepted_at IS NOT NULL AND elapsed_seconds>0
    GROUP BY problem_id,accepted_at
), facts AS (
    SELECT o.*,o.solved IS NOT NULL AS ac,p.rating AS difficulty,p.tags,t.seconds,
           (o.solved AT TIME ZONE 'Asia/Shanghai')::date AS solved_day
    FROM outcomes o LEFT JOIN problems p ON p.id=o.pid
    LEFT JOIN timed t ON t.problem_id=o.pid AND t.accepted_at=o.solved
), topic_samples AS (
    SELECT tag,ac,first_ac,seconds,difficulty,
           CASE WHEN first_day>today-90 THEN 1.5 ELSE 1 END AS weight,
           55*ac::int + 35*first_ac::int +
           coalesce(10*1800.0/(1800+seconds),5) +
           CASE WHEN difficulty IS NULL OR rating IS NULL THEN 0
                ELSE greatest(-15,least(15,(difficulty-rating)/40.0)) END AS points
    FROM facts CROSS JOIN calendar
    CROSS JOIN LATERAL (SELECT DISTINCT unnest(tags) AS tag) topics
    WHERE tag IN ('dp','greedy','graphs','math','data structures','binary search',
                  'strings','constructive algorithms','two pointers')
), skills AS (
    SELECT tag,count(*) AS total,count(*) FILTER (WHERE ac) AS solved,
           count(*) FILTER (WHERE first_ac) AS first,round(avg(difficulty)) AS difficulty,
           count(seconds) AS timed,round(avg(seconds)) AS seconds,
           round((sum(weight*greatest(0,least(100,points)))+250)/(sum(weight)+5)) AS score
    FROM topic_samples GROUP BY tag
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
    WHERE day>today-30 GROUP BY day
), daily AS (
    SELECT today-i AS day,coalesce(total,0) AS total FROM calendar CROSS JOIN generate_series(0,29) i
    LEFT JOIN activity a ON a.day=today-i
), bands AS (
    SELECT difficulty/200*200 AS low,count(*) AS total,count(*) FILTER (WHERE ac) AS solved
    FROM facts GROUP BY 1
)
SELECT jsonb_build_object(
    'rating',rating,'total',count(contest),'solved',count(*) FILTER (WHERE ac),
    'first',count(*) FILTER (WHERE first_ac),'timed',count(seconds),'seconds',round(avg(seconds)),
    'skills',coalesce((SELECT jsonb_agg(skills) FROM skills),'[]'::jsonb),
    'weeks',(SELECT jsonb_agg(weekly ORDER BY start) FROM weekly),
    'days',(SELECT jsonb_agg(daily ORDER BY day) FROM daily),
    'bands',coalesce((SELECT jsonb_agg(bands ORDER BY low) FROM bands),'[]'::jsonb),
    'ratings',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'day',(updated_at AT TIME ZONE 'Asia/Shanghai')::date,'value',new_rating,'name',contest_name)
        ORDER BY updated_at,contest_id) FROM rating_changes WHERE profile_id=1),'[]'::jsonb)
) AS report
FROM calendar LEFT JOIN facts ON true GROUP BY rating;
