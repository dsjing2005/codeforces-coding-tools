import type { ReviewLocation, Target, scheduleLabels } from "../diagnosis";
import type { FollowUp } from "../followUpData";

type Problem = { contest: number; index: string; title: string; day: string };
export type Case = Problem & {
  run: string; skill: string | null; topic: string; schedule: keyof typeof scheduleLabels;
};
type Attempts = ReviewLocation & { rating: number | null; attempts: number; pending: number };
export type Exercise = Problem & Attempts & {
  matched: boolean; prior: boolean; skipped: boolean; outcome: Exclude<FollowUp["state"], "late">;
  task: string | null; reason: string | null; late: boolean; solvedDay: string | null;
  reassignedDay?: string | null;
};
export type Detail = Attempts & {
  run: string; choice: Target["source"]; model: string | null; statement: string | null;
  summary: string | null; reason: string | null; practice: string | null; accepted: boolean;
  timelineComplete?: boolean;
  evidence: { ref: string; submissionId?: string; line?: number; source?: string; text?: string }[];
  exercises: Exercise[];
};
export type Report = { cases: Case[]; detail: Detail | null; refreshAt?: number | null };

export function exclusion(origin: Detail, item: Exercise) {
  if (!item.matched) return "仅同主题";
  if (item.prior) return "以前尝试过";
  if (origin.rating == null || item.rating == null) return "缺少难度";
  if (Math.abs(origin.rating - item.rating) > 100) return "难度差超过 100 分";
  if (item.pending || item.outcome === "judging") return "等待判题";
  if (item.skipped || item.outcome === "skipped") return "已跳过";
  if (!item.attempts) return "暂无有效提交";
  return null;
}

export function progress(origin: Detail) {
  const seen = new Set<string>();
  const rows = origin.exercises.map(item => {
    const key = item.contest + "/" + item.index;
    const excluded = exclusion(origin, item) ?? (seen.has(key) ? "重复布置" : null);
    if (!excluded) seen.add(key);
    return { item, excluded };
  });
  const samples = rows.filter(row => !row.excluded).map(row => row.item);
  const passed = samples.filter(item => item.outcome === "accepted");
  const first = passed.filter(item => item.attempts === 1).length;
  const count = samples.length;
  const baseline = origin.timelineComplete !== false && origin.pending === 0 && origin.attempts > 0;
  const originalFirst = baseline && origin.accepted && origin.attempts === 1;
  // Include attempted, unsolved problems in the denominator. Do not compare
  // mean attempts among successes alone, which would hide stalled exercises.
  const better = passed.filter(item => origin.accepted ? item.attempts < origin.attempts :
    item.attempts <= origin.attempts).length;
  let label = "等待补练";
  let explanation = "还没有布置对应的补练题。";
  let positive = false;
  if (!baseline) {
    label = "原题缺少可比记录";
    explanation = origin.timelineComplete === false ? "原题的历史提交时间线不完整，无法比较前后表现。" :
      origin.pending ? "诊断时原题仍有待判提交。可在判定完成后重新复盘。" :
      "诊断时没有有效提交，可查看补练结果，暂时无法比较前后表现。";
  } else if (origin.exercises.length && !count) {
    label = "暂无可比补练";
    explanation = "可在「如何训练」中查看各题未计入比较的原因。";
  } else if (count === 1) {
    label = "还需更多样本";
    explanation = "目前只有 1 道可比题，至少需要 2 道才能观察表现是否一致。";
  } else if (count >= 2) {
    if (originalFirst) {
      positive = first === count;
      label = positive ? "保持一次通过" : "一次通过表现有波动";
      explanation = `原题首交即通过，补练中有 ${first} / ${count} 题首交通过。`;
    } else {
      positive = better === count;
      label = positive ? "本组表现改善" : better ? "部分题有改善" : "暂未观察到改善";
      explanation = origin.accepted
        ? `原题用 ${origin.attempts} 次提交通过，补练中有 ${better} / ${count} 题用更少的提交通过。`
        : `原题在 ${origin.attempts} 次有效提交内未通过，补练中有 ${better} / ${count} 题在同样次数内通过。`;
    }
  }
  return { rows, count, passed:passed.length, first, baseline, originalFirst, label, explanation, positive };
}
