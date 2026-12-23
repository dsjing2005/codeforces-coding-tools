import { useCallback, useEffect, useRef, useState } from "react";
import { call, usePolling } from "./api";
import type { ManualSections } from "./Statement";

export type Run = {
  id: string; level: number; state: "queued" | "running" | "done" | "failed" | "cancelled";
  canCancel: boolean; cloudStarted: boolean;
  result: Record<string,string> | null; resultSource: string | null; stale: boolean;
  ms: number | null; metrics: { prompt_tokens?: number; completion_tokens?: number };
  error: string | null; version: string; source: string; model: string; resultModel: string | null;
};
export const pending = (run: Run) => run.state === "queued" || run.state === "running";

export function nextHint(runs: Run[]) {
  for (const level of [1, 2, 3]) {
    const hint = runs.find(run => run.level === level);
    if (!hint) return level;
    // A cancelled regeneration still has the previous successful hint.
    if (pending(hint) || !hint.result) return undefined;
  }
}

type Status = { runs: Run[]; savedStatement?: string | null };

export function assistRequest(runs: Run[], level: number, model: string, key: string, manual?: ManualSections) {
  return { level, role: level ? "hint" : "solver", key, expectedModel: model,
    expectedRun: runs.find(run => run.level === level)?.id ?? null, manual };
}

export function useAssist(id: string, position: number, model: string) {
  const [status, setStatus] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState("");
  const [writeError, setWriteError] = useState("");
  const writing = useRef(false);
  const sequence = useRef(0);
  const runs = status?.runs ?? [];

  const load = useCallback(async (current: number) => {
    try {
      const params = new URLSearchParams({ id, position: String(position) });
      const result = await call<Status>("/api/assist?" + params);
      if (current !== sequence.current) return;
      setStatus(result);
      setReadError("");
    } catch (error) {
      if (current === sequence.current) setReadError((error as Error).message);
    }
  }, [id, position]);

  const read = useCallback(async () => {
    if (!writing.current) await load(++sequence.current);
  }, [load]);
  useEffect(() => {
    const refresh = () => void read();
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      ++sequence.current;
      writing.current = false;
    };
  }, [read]);
  usePolling(read, 1500, !busy && runs.some(pending), false);

  // A lost POST response can still mean a paid task was queued. Reconcile
  // through a read, and never send another generation as an automatic retry.
  async function update(operation: () => Promise<Status | undefined>) {
    if (writing.current || !status || readError) return;
    writing.current = true;
    const current = ++sequence.current;
    setBusy(true);
    setWriteError("");
    try {
      const result = await operation();
      if (current !== sequence.current) return;
      if (result) setStatus(result);
      else await load(current);
    } catch (error) {
      if (current !== sequence.current) return;
      setWriteError((error as Error).message);
      await load(current);
    } finally {
      if (current === sequence.current) {
        writing.current = false;
        setBusy(false);
      }
    }
  }

  const request = (level: number, manual?: ManualSections) => update(async () => {
    await call("/api/assist", { id, position, ...assistRequest(runs, level, model, crypto.randomUUID(), manual) });
    return undefined;
  });
  const cancel = (run: Run) => update(() => call<Status>("/api/assist/cancel", { id, position, run: run.id }));

  return { runs, savedStatement: status?.savedStatement ?? "", disabled: !status || busy || !!readError,
    busy, error: [writeError, readError].filter(Boolean).join(" "), request, cancel,
    refresh: () => { setWriteError(""); void read(); } };
}
