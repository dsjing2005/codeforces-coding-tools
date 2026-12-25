import { useCallback, useRef, useState } from "react";
import { call, usePolling } from "./api";
import type { ReviewModel } from "./model";
import type { Session } from "./practiceSession";

export type Scope = "profile" | "rating" | "catalog" | "submissions" | "sources";
export type SyncState = {
  started: number | null; status: "idle" | "running" | "ready" | "failed"; success: number | null; error: string | null;
  checkpoint?: {
    complete?: boolean; offset?: number; catchUp?: boolean;
    coverage?: { cached: number; total: number };
    repair?: { total: number; checked: number; recovered: number };
  };
};
export type Dashboard = {
  today: string;
  sourceConfigured: boolean;
  reviewModel: ReviewModel;
  reviewModelName: string;
  reviewRevision: string;
  pendingReviews: number;
  profile: { handle: string; rating: number | null; maxRating: number | null } | null;
  ready: boolean; job: { running: boolean; error: string };
  sync: Partial<Record<Scope, SyncState | null>>;
  session: Session | null;
};

// A timer tick or a new transport response alone does not invalidate derived views.
export function dashboardRevisions(data: Dashboard | null) {
  if (!data) return { revision: "", practiceRevision: "", reviewRevision: "" };
  const { profile, sync, session } = data;
  const updates = [sync.rating, sync.catalog, sync.submissions, sync.sources].map(state =>
    state?.status === "failed" ? state.started : state?.success);
  const revision = [data.today, profile?.handle, profile?.rating, ...updates].join("/");
  const practiceRevision = [revision, session?.id, session?.end,
    session?.items.filter(item => item.skipped).map(item => item.position).join(",")].join("/");
  // A background review can finish without a Codeforces sync or session change.
  // Do not invalidate analytics, coverage or archive reads on each queue update.
  return { revision, practiceRevision, reviewRevision: practiceRevision + "/" + (data.reviewRevision ?? "") };
}

export function useDashboard() {
  const [data, setData] = useState<Dashboard | null>(null);
  const sequence = useRef(0);
  const lastAction = useRef<Promise<boolean> | null>(null);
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

  async function perform(path: string, body: object) {
    setError("");
    try {
      const result = await call<Session | { ok: boolean }>(path, body);
      if ("items" in result) {
        // A session response already contains all timers. Drop older polls
        // and let the next regular tick update the rest of the dashboard.
        ++sequence.current;
        setData((previous) => previous && (path === "/api/practice" || previous.session?.id === result.id)
          ? { ...previous, session: result } : previous);
        setTakenAt(performance.now());
        setTransportError("");
      } else {
        await refresh();
      }
      return true;
    } catch (failure) {
      setError((failure as Error).message);
      // A lost response or a stale last-item check needs a fresh read.
      await refresh();
      return false;
    }
  }

  // Problem links remain usable while a previous timer switch is in flight.
  // Send writes in click order so an older start cannot stop a newer timer.
  function action(path: string, body: object) {
    setBusy(true);
    const submit = () => perform(path, body);
    const request = lastAction.current ? lastAction.current.then(submit) : submit();
    lastAction.current = request;
    return request.finally(() => {
      if (lastAction.current === request) {
        lastAction.current = null;
        setBusy(false);
      }
    });
  }

  const clearError = useCallback(() => setError(""), []);
  return { data, ...dashboardRevisions(data), takenAt, busy, action,
    error: error || transportError, clearError };
}
