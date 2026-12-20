import { useCallback, useRef, useState } from "react";
import { call, usePolling } from "./api";
import type { ReviewModel } from "./Review";
import type { Feedback } from "./PracticeFeedback";

export type Scope = "profile" | "rating" | "catalog" | "submissions" | "sources";
export const topicLabels: Record<string, string> = {
  implementation: "模拟与实现", math: "数学", greedy: "贪心", "brute force": "枚举",
  sortings: "排序", "binary search": "二分查找", "two pointers": "双指针",
  "data structures": "数据结构", dp: "动态规划", graphs: "图论",
  "dfs and similar": "深度优先搜索", strings: "字符串", "number theory": "数论", combinatorics: "组合数学",
  "constructive algorithms": "构造", bitmasks: "位运算", trees: "树", geometry: "几何",
  games: "博弈", "divide and conquer": "分治",
};
export type Item = {
  position: number; contest: number; index: string; title: string; rating: number;
  tags: string[]; newTags: string[]; skipped: boolean; focusTopic: string | null;
  coverageTopic: string | null; skillLabels: string[];
  focusSkillLabel: string | null;
  focusRationale: string | null; focusReference: string | null; focusRequirement: string | null;
  focusMistake: string | null;
  reminderAcknowledged: boolean;
  acceptedAt: number | null; attempts: number; elapsed: number; running: boolean;
};
export type Session = {
  id: string; target: number; start: number; period: string; end: number | null;
  recommendation?: {
    base: number; sample: number; easy: number; blocked: number;
    feedback?: Feedback;
    reinforcement?: { topic: string; skill?: string; sample: number; blocked: number };
  } | null;
  reminderAfter: number; items: Item[];
};
export function elapsedAt(item: Item, takenAt: number, now: number) {
  return item.elapsed + (item.running ? Math.max(0, Math.floor((now - takenAt) / 1000)) : 0);
}

export type SyncState = {
  started: number | null; status: "idle" | "running" | "ready" | "failed"; success: number | null; error: string | null;
  checkpoint?: { complete?: boolean; offset?: number; catchUp?: boolean };
};
export type Dashboard = {
  today: string;
  sourceConfigured: boolean;
  reviewModel: ReviewModel;
  reviewModelName: string;
  profile: { handle: string; rating: number | null; maxRating: number | null } | null;
  ready: boolean; job: { running: boolean; error: string };
  sync: Partial<Record<Scope, SyncState | null>>;
  session: Session | null;
};

// A timer tick or a new transport response alone does not invalidate derived views.
function syncRevision(data: Dashboard) {
  const { profile, sync } = data;
  const updates = [sync.rating, sync.catalog, sync.submissions, sync.sources].map(state =>
    state?.status === "failed" ? state.started : state?.success);
  return [data.today, profile?.handle, profile?.rating, ...updates].join("/");
}

export function useDashboard() {
  const [data, setData] = useState<Dashboard | null>(null);
  const sequence = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [transportError, setTransportError] = useState("");
  const [takenAt, setTakenAt] = useState(() => performance.now());

  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const next = await call<Dashboard>("/api/dashboard?history=0&coverage=0");
      if (request !== sequence.current) return;
      setData(next);
      setTakenAt(performance.now());
      setTransportError("");
    } catch (failure) {
      if (request === sequence.current) setTransportError((failure as Error).message);
    }
  }, []);

  usePolling(refresh, 3500);

  async function action(path: string, body: object) {
    setBusy(true);
    setError("");
    try {
      const result = await call<Session | { ok: boolean }>(path, body);
      if ("items" in result) {
        setData((previous) => previous && (path === "/api/practice" || previous.session?.id === result.id)
          ? { ...previous, session: result } : previous);
        setTakenAt(performance.now());
      }
      await refresh();
      return true;
    } catch (failure) {
      setError((failure as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const clearError = useCallback(() => setError(""), []);
  return { data, revision: data ? syncRevision(data) : "", takenAt, busy, action,
    error: error || transportError, clearError };
}
