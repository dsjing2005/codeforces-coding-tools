import { topicLabels } from "./topics";

export const choiceLabels = {
  automatic: "AI 自动诊断", manual: "手动指定", changed: "用户改选", suggested: "确认本地预选", confirmed: "确认模型建议",
  legacy: "历史诊断", reinforcement: "近期巩固", retry: "受阻后换题", note: "笔记匹配",
};
export type Target = { topic: string; skillKey?: string; skillLabel?: string; source: keyof typeof choiceLabels };
export function targetLabel(target: Target) {
  return target.skillLabel ?? topicLabels[target.topic] ?? target.topic;
}
export type Focus = {
  run: string; revision: number; state: "pending" | "confirmed" | "dismissed";
  topic: string | null; skillLabel: string | null; assigned: boolean; source: Target["source"] | null;
};

export function ReviewFocus({ focus, disabled, onStop }: {
  focus: Focus; disabled: boolean; onStop: () => void;
}) {
  if (focus.state === "pending") return <p className="muted">
    这条旧版复盘尚未安排补练。点击「保存并分析」后，AI 会根据最新材料重新判断。
  </p>;
  if (focus.state === "dismissed") return <p className="muted" role="status">
    本次复盘已停止后续补练。{focus.assigned && "已布置的题目保留。"}
  </p>;
  const target = focus.skillLabel ?? (focus.topic && (topicLabels[focus.topic] ?? focus.topic));
  return <section className="review-focus" aria-label="补练安排">
    <strong role="status">补练方向 · {target}</strong>
    <p className="muted">{focus.source && choiceLabels[focus.source]} · {focus.skillLabel
      ? "优先安排同考点变式。" : "按主题匹配练习。"}如诊断有偏差，可补充想法后重新分析。</p>
    <div className="action-inline">
      <button type="button" className="button small subtle" disabled={disabled} onClick={onStop}>
        停止后续补练
      </button>
      {focus.assigned && <small>已布置的题目会保留。</small>}
    </div>
  </section>;
}
