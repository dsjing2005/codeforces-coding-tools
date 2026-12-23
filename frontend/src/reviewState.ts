import type { ModelSelection } from "./model";
import type { Feedback, Variant } from "./PracticeFeedback";
import type { Focus, Target } from "./ReviewFocus";
import type { StatementInfo, StatementMirror } from "./Statement";

export type ReviewLocation = { id: string; position: number };
export type SubmissionInfo = { id: string; verdict: string | null; hasSource: boolean };

export type Evidence = { submissionId?: string; quote: string; side?: "-" | "+"; line?: number; source?: "reflection" | "answer" };
type Decision = {
  summary?: string; practice?: string; question?: string; topic?: string;
  skillLabel?: string; skillReason?: string; skills?: string[]; evidence?: Evidence[];
};
export type Material = {
  statementInfo?: StatementInfo;
  practiceContext?: {
    assignment?: Target & { outcome: Related["variantStatus"]; rating: number; attempts: number; pending?: number; origin?: string;
      originPractice?: string; task?: string };
    previousChoice?: Target;
  };
  truth: { tags: string[]; statement?: {
    url: string; source?: StatementMirror; description: string; input: string; output: string; note?: string; truncated: boolean;
    truncatedFields?: ("description" | "input" | "output" | "note")[];
    omittedExamples?: number;
    examples: { input: string; output: string; sampleNumber?: number }[];
  } | null; submissions: { total: number; withSource: number;
    timeline: (SubmissionInfo & { time: number })[];
    adjacentDiffs: { before: string; after: string; diff: string; truncated: boolean }[];
    sourceSnapshot?: { submissionId: string; verdict: string; truncated: boolean;
      citations: { line: number; quote: string }[];
    };
  } };
  userReport: { reflection: string; knownStatement: string; answers?: { question: string; answer: string }[] };
  missing: string[];
};
export type Related = {
  runId: number;
  choiceSource: Target["source"];
  origin: boolean;
  topic: string; issueKey: string; problem: string; contest: number; index: string;
  session: string; position: number;
  variantStatus: "unassigned" | "assigned" | "attempted" | "accepted" | "skipped" | "blocked" | "judging";
  reviewAfter?: number | null;
  acceptedVariants: number; roundAccepted: number; schedule: keyof typeof scheduleLabels;
  variantContest: number | null; variantIndex: string | null;
  variantTitle: string | null;
  skillLabel: string | null; variantSkillLabel: string | null;
  model?: ModelSelection | null;
  previewIssue?: "claimed" | "smallPool";
  preview?: { contest: number; index: string; title: string; rating: number; matchedSkill: boolean;
    commonMistake?: string | null; next: boolean; feedback?: Feedback; variant?: Variant;
  } | null;
};
export type ReviewState = {
  state: "idle" | "queued" | "running" | "diagnosis" | "question" | "insufficient" | "failed" | "cancelled" | "cloud_unknown";
  attempt?: string;
  model?: ModelSelection | null;
  cloudStarted?: boolean;
  reflection: string;
  statement: string;
  statementInfo?: StatementInfo;
  currentSubmissions?: SubmissionInfo[];
  stale?: boolean;
  result?: Decision | null;
  previousDiagnosis?: Decision | null;
  perception?: Material | null;
  perceptionModel?: ModelSelection | null;
  answers?: { question: string; answer: string }[];
  answerStart?: number;
  history: Related[];
  queueReviewAfter?: number | null;
  focus?: Focus | null;
};

// A different skill can take the first slot when its spacing period ends,
// even if that skill's panel isn't open or in this problem's history.
export function nextReviewTime(review: ReviewState | null) {
  return Math.min(review?.queueReviewAfter ?? Infinity,
    ...(review?.history ?? []).map(entry => entry.reviewAfter ?? Infinity));
}

// Only changes to this problem's inputs can invalidate other open previews.
// A refreshed history is itself an output of the queue and must not trigger another refresh.
export function reviewQueueChanged(previous: ReviewState | null, current: ReviewState) {
  if (!previous) return false;
  const stage = (state: ReviewState["state"]) => state === "queued" ? "running" : state;
  return stage(previous.state) !== stage(current.state) ||
    previous.attempt !== current.attempt || previous.reflection !== current.reflection ||
    previous.focus?.run !== current.focus?.run || previous.focus?.revision !== current.focus?.revision ||
    previous.focus?.state !== current.focus?.state;
}

export const reviewStates: Record<ReviewState["state"], string> = {
  idle: "", queued: "排队中", running: "分析中", diagnosis: "诊断",
  question: "需要补充", insufficient: "证据不足", failed: "分析未完成",
  cancelled: "已取消", cloud_unknown: "云端调用中断",
};
export const scheduleLabels = {
  reviewing: "正在重新分析，暂缓安排补练",
  ready: "可安排补练", pending: "先完成已布置的补练", complete: "本轮已完成，暂停追加",
  spacing: "等待间隔复习",
  reassess: "连续两道补练受阻，暂停追加",
  topic_done: "已通过同主题题目", expired: "已超过 14 天补练期",
  inactive: "历史诊断", superseded: "按同考点的较新诊断安排",
};
