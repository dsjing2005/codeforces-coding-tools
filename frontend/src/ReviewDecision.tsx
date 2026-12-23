import { modelLabel } from "./model";
import { reviewStates, type ReviewState } from "./reviewState";
import { topicLabels } from "./topics";

export function ReviewDecision({ review, contest }: { review: ReviewState; contest: number }) {
  const { previousDiagnosis, state, stale } = review;
  const result = previousDiagnosis ?? review.result;
  if (!result) return null;
  const historical = previousDiagnosis || (stale && ["diagnosis", "question", "insufficient"].includes(state));
  let title: string = reviewStates[state];
  if (previousDiagnosis) title = "上次诊断 · " + modelLabel(review.perceptionModel);
  else if (historical) title = state === "question" ? "上次追问" : "上次分析 · " + reviewStates[state];
  return <div className="review-decision" aria-live="polite">
    <strong>{title}</strong>
    {stale && state === "question" && <p>{result.question}</p>}
    {stale && historical && <p className="muted">想法已修改，旧结果仅供参考。点击「保存并分析」可复盘当前想法。</p>}
    {result.summary && (previousDiagnosis || review.state !== "cloud_unknown") && <p>{result.summary}</p>}
    {result.practice && <p><strong>补练建议</strong>　{result.practice}</p>}
    {result.skills?.length ? <p>解题技巧　{result.skills.join("、")}</p> : null}
    {result.skillLabel ? <p>模型建议考点　{result.skillLabel}</p> : result.topic && <p>模型建议主题　{topicLabels[result.topic] ?? result.topic}</p>}
    {result.skillReason && <p>模型推测　{result.skillReason}</p>}
    {result.evidence?.length ? <ul>{result.evidence.map(({ submissionId, quote, side, line, source }, index) =>
      <li key={index}>{submissionId ? <a href={`https://codeforces.com/contest/${contest}/submission/${submissionId}`}
        target="_blank" rel="noreferrer">提交 #{submissionId}</a> : <span>{source === "answer" ? "追问回答" : "用户自述"}</span>}
        {side && <span> · {side === "-" ? "改动前" : "改动后"}</span>}
        {line && <span> · 第 {line} 行</span>}
        <code>{quote}</code>
      </li>)}</ul> : null}
  </div>;
}
