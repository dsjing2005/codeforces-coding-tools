import { problemUrl } from "./api";

export type Variant = { reason: string; task: string };

export function VariantAdvice({ variant }: { variant: Variant }) {
  return <div className="variant-advice">
    <p><strong>本题自测</strong>　{variant.task}</p>
    <p className="muted">DeepSeek 选题理由　{variant.reason}</p>
  </div>;
}

export type Feedback = {
  session: string; position: number; contest: number; index: string;
  outcome: "accepted" | "blocked" | "skipped"; attempts: number; pending?: number;
  rating: number; aim: number; retry: boolean;
};

export function PracticeFeedback({ feedback, rating }: { feedback: Feedback; rating: number }) {
  const { contest, index, outcome, attempts, aim } = feedback;
  const result = outcome === "skipped" ? "已跳过"
    : outcome === "blocked" ? `提交 ${attempts} 次仍未通过`
    : feedback.pending ? `已通过，当时还有 ${feedback.pending} 次更早的提交待判`
    : attempts === 1 ? "首次提交通过" : `第 ${attempts} 次提交通过`;
  return <p className="muted">上次补练 <a href={problemUrl(contest, index)} target="_blank" rel="noreferrer">
    {contest}{index}</a>（{feedback.rating} 分）{result}。本次优先选 {aim} 分附近的题
    {rating !== aim && `，匹配到 ${rating} 分`}。</p>;
}
