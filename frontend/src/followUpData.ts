import type { ReviewLocation } from "./diagnosis";

export const states = {
  assigned: "暂无有效提交", attempted: "已尝试", blocked: "多次未通过",
  skipped: "已跳过", accepted: "组内通过", late: "结束后通过", judging: "等待判题",
};
export const filters = { all: "全部", pending: "待完成", judging: "有待判", accepted: states.accepted, late: states.late };
export type AssignmentWindow = { assignedAt?: number; reassignedAt?: number };

// Codeforces timestamps use seconds. The boundary second belongs to the
// earlier assignment, just as in practice_attempt_summary.
export function submissionScope(time: number, assignment?: AssignmentWindow) {
  if (assignment?.assignedAt == null) return "";
  if (time <= assignment.assignedAt) return "布置前";
  if (assignment.reassignedAt != null && time > assignment.reassignedAt) return "后续练习";
  return "本次补练";
}

export function reassignmentNote(day?: string | null) {
  return day ? `${day} 已重新布置，之后的提交归入新练习。` : "";
}

export type FollowUp = ReviewLocation & {
  contest: number; index: string; title: string; difficulty: number;
  topic: string | null; skill: string | null; reinforcement: boolean; retry: boolean;
  attempts: number; pending?: number; day: string; solvedDay: string | null; reassignedDay?: string | null;
  state: keyof typeof states; origin: ReviewLocation | null; run: string | null;
};
export type FollowUpLocation = { filter: keyof typeof filters; page: number };
export type FollowUpNavigation = {
  restore: FollowUpLocation | null;
  onOpenFollowUp: (id: string, position: number, location: FollowUpLocation) => void;
  onOpenTraining: (run: string, location: FollowUpLocation) => void;
};

export function followUpPage(items: FollowUp[], location: FollowUpLocation) {
  const pageSize = 5;
  const groups = {
    all: items, pending: items.filter(item => !item.solvedDay && !item.reassignedDay),
    judging: items.filter(item => item.pending || item.state === "judging"),
    accepted: items.filter(item => item.state === "accepted"), late: items.filter(item => item.state === "late"),
  };
  const { filter } = location;
  const filtered = groups[filter];
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(location.page, pages);
  return { groups, pages, page, filter, rows: filtered.slice((page - 1) * pageSize, page * pageSize) };
}
