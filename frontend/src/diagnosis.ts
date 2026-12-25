import { topicLabels } from "./topics";

export type ReviewLocation = { id: string; position: number };

export const choiceLabels = {
  automatic: "AI 自动诊断", manual: "手动指定", changed: "用户改选", suggested: "确认本地预选", confirmed: "确认模型建议",
  legacy: "历史诊断", reinforcement: "近期巩固", retry: "受阻后换题", note: "笔记匹配",
};
export type Target = { topic: string; skillKey?: string; skillLabel?: string; source: keyof typeof choiceLabels };
export function focusLabel(topic: string | null, skill?: string | null) {
  return skill ?? (topic && (topicLabels[topic] ?? topic));
}
export function targetLabel(target: Target) {
  return focusLabel(target.topic, target.skillLabel);
}
export type Focus = {
  run: string; revision: number; state: "pending" | "confirmed" | "dismissed";
  topic: string | null; skillLabel: string | null; assigned: boolean; source: Target["source"] | null;
};

export const scheduleLabels = {
  reviewing: "正在重新分析，暂缓安排补练",
  ready: "可安排补练", pending: "先完成已布置的补练", complete: "本轮已完成，暂停追加",
  spacing: "等待间隔复习",
  reassess: "连续两道补练受阻，暂停追加",
  topic_done: "已通过同主题题目", expired: "已超过 14 天补练期",
  inactive: "历史诊断", superseded: "按同考点的较新诊断安排",
};
