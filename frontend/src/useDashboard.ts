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
