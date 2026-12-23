-- Keep display order independent of the tie-break used to select a single primary tag.
CREATE OR REPLACE FUNCTION practice_topic_catalog()
RETURNS TABLE(tag text, display_order integer, priority integer)
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    VALUES
        ('implementation',1,20), ('math',2,19), ('greedy',3,16), ('brute force',4,18),
        ('sortings',5,17), ('binary search',6,9), ('two pointers',7,10), ('data structures',8,11),
        ('dp',9,6), ('graphs',10,7), ('dfs and similar',11,8), ('strings',12,12),
        ('number theory',13,13), ('combinatorics',14,14), ('constructive algorithms',15,15),
        ('bitmasks',16,5), ('trees',17,1), ('geometry',18,3), ('games',19,4),
        ('divide and conquer',20,2)
$$;

CREATE OR REPLACE FUNCTION practice_topics()
RETURNS text[] LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT array_agg(tag ORDER BY display_order) FROM practice_topic_catalog()
$$;

CREATE OR REPLACE FUNCTION practice_primary_topic(tags text[], marked_topics text[])
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT tag FROM practice_topic_catalog()
    WHERE tag=ANY(tags)
    ORDER BY coalesce(tag=ANY(marked_topics),false) DESC,priority
    LIMIT 1
$$;
