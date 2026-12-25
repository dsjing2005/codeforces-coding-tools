import { hasTimeline, type ReviewState, type SubmissionInfo } from "./reviewState";
import { statementGaps, statementOrigin } from "./statementInfo";

// Only cloud reviews retain the full text. A clipped local excerpt must never
// be offered as a replacement for the shared supplement.
function previousSupplement(review: ReviewState) {
  if (review.perceptionModel?.source !== "deepseek") return undefined;
  const text = review.perception?.userReport?.knownStatement;
  return typeof text === "string" && text !== review.statement ? text : undefined;
}

export function ReviewSupplement({ review, draft, disabled, onEdit }: {
  review: ReviewState; draft?: string; disabled: boolean; onEdit: (text: string) => void;
}) {
  const previous = previousSupplement(review);
  const info = review.statementInfo;
  const missing = info?.state === "unavailable" || info?.state === "fallback" || statementGaps(info) ||
    review.perception?.truth?.statement?.truncated ||
    (review.perception && info?.state === "unchecked") || (review.perception?.truth?.statement === null && !info);
  if (!missing && !review.statement && draft === undefined && !previous) return null;
  return <>
    <label>补充题面（可选）
      {review.perception?.truth?.statement?.truncated &&
        <small className="muted">上次分析使用了题面节选，可在这里补充被省略的约束或样例。</small>}
      <textarea rows={2} value={draft ?? review.statement} maxLength={4000} disabled={disabled}
        onChange={event => onEdit(event.target.value)}
        placeholder="粘贴题目描述、输入、输出或样例" />
      <small className="muted">同一道题的练习共享已保存的补充内容。云端复盘会使用提交时的版本。</small>
    </label>
    {previous !== undefined && draft === undefined && !disabled &&
      <button type="button" className="button small subtle" onClick={() => onEdit(previous)}>
        {previous ? "将上次分析的补充题面填入草稿" : "按上次分析清空补充题面草稿"}
      </button>}
  </>;
}

function submissionChanges(before: SubmissionInfo[], now: SubmissionInfo[]) {
  const previous = new Map(before.map(entry => [entry.id, entry]));
  let added = 0, recovered = 0, judged = 0, unavailable = 0;
  for (const entry of now) {
    const old = previous.get(entry.id);
    if (!old) {
      added++;
      continue;
    }
    previous.delete(entry.id);
    if (old.verdict !== entry.verdict) judged++;
    if (!old.hasSource && entry.hasSource) recovered++;
    if (old.hasSource && !entry.hasSource) unavailable++;
  }
  const changes: string[] = [];
  if (added) changes.push(`新增 ${added} 次提交`);
  if (recovered) changes.push(`补齐 ${recovered} 份源码`);
  if (judged) changes.push(`${judged} 次提交的判定有更新`);
  if (previous.size) changes.push("本次复盘的提交范围已调整");
  if (unavailable) changes.push(`${unavailable} 份源码当前不可用`);
  return changes;
}

export function evidenceChanges(review: ReviewState) {
  const previous = review.perception;
  if (!previous?.truth) return [];
  const { submissions, statement } = previous.truth;
  const changes = hasTimeline(submissions?.timeline, submissions?.total) && review.currentSubmissions
    ? submissionChanges(submissions.timeline, review.currentSubmissions) : [];
  const state = review.statementInfo?.state;
  const source = review.statementInfo?.source ?? "luogu";
  if ((state === "cached" || state === "fetched") && (!statement || statement.source))
    changes.push("已获取官方题面");
  else if (state === "fallback" && source !== statement?.source)
    changes.push("已获取" + statementOrigin(source));
  else if (statement && (state === "unchecked" || state === "unavailable"))
    changes.push(`上次使用的题面（${statementOrigin(statement.source)}）当前不可用`);
  if (previousSupplement(review) !== undefined)
    changes.push("已保存的补充题面有变化");
  return changes;
}

export function ReviewEvidence({ entries, changes }: { entries?: SubmissionInfo[]; changes: string[] }) {
  const first = entries?.[0];
  const accepted = entries?.find(entry => entry.verdict === "OK");
  const pending = entries?.filter(entry => entry.verdict === null || entry.verdict === "TESTING").length ?? 0;
  const missing: string[] = [];
  if (first && !first.hasSource) missing.push(first === accepted ? "首交通过版本" : "首次提交");
  if (accepted && first !== accepted && !accepted.hasSource) missing.push("首次通过版本");
  return <>
    {entries && <p className="muted">
      {first ? <>
        本地记录 · {accepted ? "截至首次 AC" : "截至最近提交"}，共 {entries.length} 次提交，
        已保存 {entries.filter(entry => entry.hasSource).length} 份源码。
        {pending > 0 && `其中 ${pending} 次仍在判题，判定更新后可重新分析。`}
        {missing.length > 0 && `缺少${missing.join("和")}的源码。`}
      </> : "本地还没有这道题的提交记录。已交题可先同步，也可以直接填写想法。"}
    </p>}
    {changes.length > 0 && <div className="review-update" role="status">
      <strong>复盘材料有更新</strong>
      <p>{changes.join("，")}。上次分析未包含这些变化，重新分析时会使用最新材料。</p>
    </div>}
  </>;
}
