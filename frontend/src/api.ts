import { useEffect, useState } from "react";

export const problemUrl = (contest: number, index: string) =>
  `https://codeforces.com/problemset/problem/${contest}/${encodeURIComponent(index)}`;

// Schedule the next read only after the current response has been handled.
export function usePolling(read: () => Promise<void>, delay: number, enabled = true, immediate = true) {
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: number;
    async function tick() {
      await read();
      if (!stopped) timer = window.setTimeout(tick, delay);
    }
    if (immediate) void tick();
    else timer = window.setTimeout(tick, delay);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [read, delay, enabled, immediate]);
}

// Refresh on a data change. Keep the last successful read only for the same resource.
export function useSnapshot<T>(url: string | null, revision: string) {
  const [result, setResult] = useState<{ url: string; data: T } | null>(null);
  const [failure, setFailure] = useState<{ url: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setFailure(null);
    if (!url) {
      setResult(null);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    call<T>(url, undefined, signal).then(data => {
      if (!signal.aborted) setResult({ url, data });
    }).catch(error => {
      if (!signal.aborted) setFailure({ url, message: error.message });
    });
    return () => controller.abort();
  }, [url, revision, attempt]);
  return {
    data: result?.url === url ? result.data : null,
    error: failure?.url === url ? failure.message : "",
    retry: () => setAttempt(value => value + 1),
  };
}

export async function call<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, body === undefined ? {
    cache: "no-store",
    signal: signal && AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  } : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json().catch((error) => {
    if (error instanceof SyntaxError) throw new Error(`服务返回了无效数据（HTTP ${response.status}）`);
    throw error;
  });
  if (!response.ok) throw new Error(result?.error ?? `请求失败（HTTP ${response.status}）`);
  return result as T;
}
