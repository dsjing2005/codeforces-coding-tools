import type { Feedback, Variant } from "./PracticeFeedback";

export type Item = {
  position: number; contest: number; index: string; title: string; rating: number;
  tags: string[]; newTags: string[]; skipped: boolean; focusTopic: string | null;
  coverageTopic: string | null; skillLabels: string[];
  focusSkillLabel: string | null;
  focusRationale: string | null; focusReference: string | null; focusRequirement: string | null;
  focusMistake: string | null;
  reminderAcknowledged: boolean;
  acceptedAt: number | null; attempts: number; settled: number; pending: number; elapsed: number; running: boolean;
};
export type Session = {
  id: string; target: number; start: number; period: string; end: number | null;
  recommendation?: {
    base: number; sample: number; easy: number; blocked: number;
    feedback?: Feedback;
    origin?: { contest: number; index: string; practice: string; variant?: Variant };
    reinforcement?: { topic: string; skill?: string; sample: number; blocked: number };
  } | null;
  reminderAfter: number; items: Item[];
};

export function overdueItems(session: Session | null, delta: number) {
  if (!session || session.end !== null) return [];
  return session.items.filter(item => item.acceptedAt === null && !item.skipped && !item.reminderAcknowledged &&
    item.elapsed + (item.running ? delta : 0) >= session.reminderAfter);
}
