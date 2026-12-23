-- NULL means no saved snapshot. An empty string is an explicit submission.
ALTER TABLE practice_reviews ADD COLUMN IF NOT EXISTS pending_statement text;

-- Model-less pending work predates durable routing. Resuming it locally cannot incur a cloud charge.
UPDATE practice_reviews SET model_source='local',model_name='qwen-feedback'
WHERE state IN ('queued','running') AND (model_source IS NULL OR model_name IS NULL)
  AND cloud_sent_at IS NULL;

-- Older jobs only had a shared, editable supplement. Never forward an
-- unverifiable version to the cloud. Local jobs retain their previous behavior.
UPDATE practice_reviews SET state='cancelled',updated_at=clock_timestamp(),
    result=jsonb_build_object('summary','升级前的任务未记录提交时的补充题面，尚未发送。请核对后重新分析。')
WHERE state IN ('queued','running') AND model_source='deepseek'
  AND cloud_sent_at IS NULL AND pending_statement IS NULL;

UPDATE practice_reviews r SET pending_statement=coalesce(t.statement,'')
FROM practice_items i LEFT JOIN problem_statements t ON t.problem_id=i.problem_id
WHERE r.session_id=i.session_id AND r.position=i.position AND r.model_source='local'
  AND r.state IN ('queued','running') AND r.pending_statement IS NULL;
