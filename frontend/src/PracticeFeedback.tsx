import { problemUrl } from "./api";

export type Feedback = {
  session: string; position: number; contest: number; index: string;
  outcome: "accepted" | "blocked" | "skipped"; attempts: number;
  rating: number; aim: number; retry: boolean;
};

export function PracticeFeedback({ feedback, rating }: { feedback: Feedback; rating: number }) {
  const { contest, index, outcome, attempts, aim } = feedback;
  const result = outcome === "skipped" ? "已跳过"
    : outcome === "blocked" ? `提交 ${attempts} 次仍未通过`
    : attempts === 1 ? "首次提交通过" : `第 ${attempts} 次提交通过`;
  return <p className="muted">上次补练 <a href={problemUrl(contest, index)} target="_blank" rel="noreferrer">
    {contest}{index}</a>（{feedback.rating} 分）{result}。本次优先选 {aim} 分附近的题
    {rating !== aim && `，匹配到 ${rating} 分`}。</p>;
}
