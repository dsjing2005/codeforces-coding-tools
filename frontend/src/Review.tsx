import { useEffect, useRef, useState } from "react";
import { modelLabel, type ModelSelection } from "./model";
import { Materials, PracticePreview, ReviewHistory } from "./ReviewDetails";
import { ReviewDecision } from "./ReviewDecision";
import { evidenceChanges, ReviewEvidence, ReviewSupplement } from "./ReviewEvidence";
import { ReviewFocus } from "./ReviewFocus";
import { scheduleLabels } from "./diagnosis";
import { reviewQueueChanged, reviewStates, type ReviewLocation } from "./reviewState";
import { useReview } from "./useReview";
import { draftValues, useReviewDraft, type Draft } from "./useReviewDraft";
import { StatementStatus } from "./Statement";

type ReviewProps = ReviewLocation & {
  contest: number; nextModel: ModelSelection; revision: string; onQueueChange: (position: number) => void;
};

function ReviewContent({ id, position, contest, nextModel, draft, updateDraft, storageError, revision, expanded, onQueueChange }: ReviewProps & {
  draft: Draft; updateDraft: (next: Draft) => void; storageError: boolean; expanded: boolean;
}) {
  const [saved, setSaved] = useState(false);
  const { review, busy, unconfirmed, error, pending, read, checkStatement, cancel, stopFollowUp, submitReview } =
    useReview({ id, position, expanded, revision });
  const writeDisabled = busy || unconfirmed;
  const previous = useRef(review);
  useEffect(() => {
    if (review && reviewQueueChanged(previous.current, review)) onQueueChange(position);
    previous.current = review;
  }, [review, onQueueChange, position]);

  function edit(field: keyof Draft, base: string, text: string) {
    const next = { ...draft };
    if (text === (field === "answer" ? "" : base)) delete next[field];
    else next[field] = { base: field === "answer" ? base : draft[field]?.base ?? base, text };
    setSaved(false);
    updateDraft(next);
  }

  async function submit(action: Parameters<typeof submitReview>[0], text: string, reflection?: string) {
    setSaved(false);
    if (!await submitReview(action, text, nextModel.name, reflection, draft.statement?.text)) return;
    const next = { ...draft };
    if (action === "answer") delete next.answer;
    else delete next.reflection;
    if (action !== "save") delete next.statement;
    updateDraft(next);
    setSaved(action === "save");
  }

  if (!review) return error
    ? <p role="alert">{error} <button type="button" className="button small subtle" onClick={() => void read()}>重试</button></p>
    : <p className="muted" role="status">正在读取复盘记录…</p>;
  const previousDiagnosis = review.previousDiagnosis;
  const changes = evidenceChanges(review);
  const result = previousDiagnosis ?? review.result;
  const { reflection, statement, question, questionKey, answer, changedNote, changedStatement, changedQuestion, conflict } =
    draftValues(draft, review, pending);
  const chosen = review.focus?.state === "confirmed"
    ? review.history.find(item => String(item.runId) === review.focus?.run) : undefined;
  const canRetryLocally = review.model?.source === "deepseek" &&
    (review.state === "cancelled" || review.state === "cloud_unknown" || review.state === "failed");
  const retryLocal = canRetryLocally && nextModel.source === "local";
  const progress = review.cloudStarted ? "已开始向云端发送" : reviewStates[review.state];
  const canCancel = review.attempt && pending && !review.cloudStarted &&
    (review.state === "queued" || review.model?.source === "deepseek");
  return <div className="review-content">
    {error && <p className="notice" role="alert">{error}
      {unconfirmed && " 已暂停提交，草稿仍可编辑。"} <button type="button" disabled={busy}
      className="button small" onClick={() => void read()}>刷新复盘</button></p>}
    {Object.keys(draft).length > 0 && <div className="draft-bar">
      <span role="status">{storageError ? "浏览器无法暂存草稿，请及时保存。" : "草稿已暂存于当前标签页"}</span>
      <button className="button small subtle" disabled={busy} onClick={() => {
        if (window.confirm("放弃本题未提交的草稿，恢复已保存内容？")) updateDraft({});
      }}>放弃草稿</button>
    </div>}
    {conflict && <div className="notice" role="alert">
      <strong>已保存的内容有更新，请核对后再保存。</strong>
      {changedNote && <p className="review-text">最新想法　{review.reflection || "（空）"}</p>}
      {changedStatement && <p className="review-text">最新题面　{review.statement || "（空）"}</p>}
      <button className="button small" disabled={busy || pending} onClick={() => {
        const next = { ...draft };
        if (next.reflection) next.reflection = { ...next.reflection, base: review.reflection };
        if (next.statement) next.statement = { ...next.statement, base: review.statement };
        updateDraft(next);
      }}>继续使用草稿</button>
    </div>}
    {changedQuestion && <p className="notice review-text">旧回答草稿未自动填入本轮追问，原文为「{draft.answer?.text}」。</p>}
    {(previousDiagnosis || review.state === "cloud_unknown") && review.result?.summary &&
      <p className="notice" role="status">{review.result.summary}</p>}
    <p className="muted">新复盘将使用的模型　{modelLabel(nextModel)}</p>
    <p className="muted">AI 将根据题面、可用源码、改动和你的反馈判断是否需要补练。有明确依据时自动安排，信息不足时会追问。
      {nextModel.source === "deepseek" && "云端复盘会发送已同步的首次提交和首次 AC 完整源码，并消耗 API 额度。有候选变式时，同一次请求还会比较练习内容。"}
    </p>
    {review.state !== "idle" && <p className="muted">
      本次任务选择的模型　{modelLabel(review.model)}
    </p>}
    {pending
      ? <p className="muted">本次复盘已锁定提交时的想法、回答和补充题面。开始分析时会读取可用的题面和已同步的提交记录。</p>
      : <ReviewEvidence entries={review.currentSubmissions} changes={changes}/>}
    <form className="review-form" onSubmit={(event) => {
      event.preventDefault();
      void submit(retryLocal ? "retryLocal" : "analyze", statement, reflection);
    }}>
      <label>这道题的想法
        <textarea rows={3} value={reflection} maxLength={2000} disabled={busy || pending}
          placeholder="哪些步骤已经会了？具体卡在哪一步？例如：我能写出二分判定，但不知道什么时候保留 mid。"
          onChange={event => edit("reflection", review.reflection, event.target.value)} />
      </label>
      {review.statementInfo && <StatementStatus info={review.statementInfo} busy={pending || writeDisabled} onCheck={checkStatement} />}
      <ReviewSupplement review={review} draft={draft.statement?.text} disabled={busy || pending}
        onEdit={text => edit("statement", review.statement, text)} />
      <div className="action-inline">
        <button className="button small primary" disabled={writeDisabled || pending || conflict}>
          {pending ? progress : retryLocal ? "改用本地 Qwen 重试" : canRetryLocally ? "用 DeepSeek 重试" : "保存并分析"}</button>
        {canCancel && <button type="button" className="button small" disabled={writeDisabled}
          onClick={() => void cancel()}>取消复盘</button>}
        {canRetryLocally && !retryLocal && <button type="button" className="button small" disabled={writeDisabled || conflict}
          onClick={() => void submit("retryLocal", statement, reflection)}>改用本地 Qwen 重试</button>}
        <button type="button" className="button small subtle" disabled={writeDisabled || pending || changedNote || reflection === review.reflection}
          onClick={() => void submit("save", reflection)}>只保存想法</button>
        {saved && <span className="muted" role="status">已保存</span>}
      </div>
    </form>
    {!pending && <ReviewDecision review={review} contest={contest} />}
    {review.focus && !pending && <>
      <ReviewFocus focus={review.focus} disabled={writeDisabled || conflict} onStop={stopFollowUp} />
      {chosen && <PracticePreview entry={chosen} />}
      {chosen && chosen.schedule !== "ready" && <p className="muted">{scheduleLabels[chosen.schedule]}</p>}
    </>}
    {question && questionKey && <form className="review-form" onSubmit={(event) => {
      event.preventDefault();
      void submit("answer", answer.trim());
    }}><label>{question}<textarea rows={2} value={answer} maxLength={700} disabled={busy}
      onChange={event => edit("answer", questionKey, event.target.value)} /></label>
      {draft.reflection && <small className="muted">提交回答时使用已保存的想法。如需改写想法，请点击「保存并分析」。</small>}
      {draft.statement && <small className="muted">提交回答时将一并保存更新后的补充题面。</small>}
      <button className="button small" disabled={writeDisabled || !answer.trim() || Boolean(changedStatement)}>提交答案并重新分析</button>
    </form>}
    {review.answers?.length ? <details className="review-materials"><summary>已保存的追问与回答</summary>
      {review.answers.map((entry, index) => <div key={index}><strong>{entry.question}</strong>
        {index < (review.answerStart ?? 0) && <small> · 旧想法下的回答，不参与新分析</small>}
        <p className="review-text">{entry.answer}</p></div>)}</details> : null}
    {review.perception && <Materials perception={review.perception} id={id} position={position} evidence={result?.evidence}
      model={review.perceptionModel} previous={pending || changes.length > 0 || !!review.stale ||
        ["failed","cancelled","cloud_unknown"].includes(review.state)} />}
    <ReviewHistory history={review.history} />
  </div>;
}

export type ReviewBack = { label: string; action: () => void };

export function Review({ draftKey, back, ...props }: ReviewProps & { draftKey: string; back?: ReviewBack }) {
  const locate = Boolean(back);
  const panel = useRef<HTMLDetailsElement>(null);
  const { draft, updateDraft, storageError } = useReviewDraft(draftKey);
  const [loaded, setLoaded] = useState(locate);
  const [expanded, setExpanded] = useState(locate);
  useEffect(() => {
    if (!locate || !panel.current) return;
    panel.current.open = true;
    panel.current.querySelector("summary")?.focus({ preventScroll: true });
    panel.current.scrollIntoView({ block: "start" });
  }, [locate]);

  return <div className="review-wrapper">
    {back && <button className="review-back" onClick={back.action}>{back.label}</button>}
    <details className="review" ref={panel} onToggle={event => {
      setExpanded(event.currentTarget.open);
      if (event.currentTarget.open) setLoaded(true);
    }}>
      <summary>做题复盘{Object.keys(draft).length > 0 && <span className="pill">有草稿</span>}</summary>
      {loaded && <ReviewContent {...props} expanded={expanded} draft={draft} updateDraft={updateDraft} storageError={storageError}/>}
    </details>
  </div>;
}
