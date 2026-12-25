import { useCallback, useEffect, useState } from "react";

export const problemUrl = (contest: number, index: string) =>
  `https://codeforces.com/problemset/problem/${contest}/${encodeURIComponent(index)}`;

// Schedule the next read only after the current response has been handled.
export function usePolling(read: () => Promise<void | number>, delay: number, enabled = true, immediate = true) {
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: number;
    async function tick() {
      const nextDelay = await read();
      if (!stopped) timer = window.setTimeout(tick, nextDelay ?? delay);
    }
    if (immediate) void tick();
    else timer = window.setTimeout(tick, delay);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [read, delay, enabled, immediate]);
}

// Refresh on a data change. Keep the last successful read only for the same resource.
export function useSnapshot<T>(url: string | null, revision: string, delay = 0) {
  const [result, setResult] = useState<{ url: string; data: T } | null>(null);
  const [failure, setFailure] = useState<{ url: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => {
    setFailure(null);
    if (!url) {
      setResult(null);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const read = () => {
      call<T>(url, undefined, signal).then(data => {
        if (!signal.aborted) setResult({ url, data });
      }).catch(error => {
        if (!signal.aborted) setFailure({ url, message: error.message });
      });
    };
    const timer = delay ? window.setTimeout(read, delay) : undefined;
    if (timer === undefined) read();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [url, revision, attempt, delay]);
  return {
    data: result?.url === url ? result.data : null,
    error: failure?.url === url ? failure.message : "",
    retry,
  };
}

export async function call<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const options: RequestInit = body === undefined ? { cache: "no-store" } : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  };
  // Statement retrieval may wait on several mirrors. Other writes only
  // acknowledge local changes or queued work, including model requests.
  const queuedWrite = body !== undefined && /^\/api\/(review|assist)(\/|$)/.test(path);
  if (body === undefined || path !== "/api/statement") {
    const timeout = AbortSignal.timeout(body === undefined ? 15000 : 30000);
    options.signal = signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : timeout;
  } else options.signal = signal;
  try {
    const response = await fetch(path, options);
    const result = await response.json().catch((error) => {
      if (error instanceof SyntaxError) throw new Error(`服务返回了无效数据（HTTP ${response.status}）`);
      throw error;
    });
    if (!response.ok) throw new Error(result?.error ?? `请求失败（HTTP ${response.status}）`);
    return result as T;
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      if (body === undefined) throw new Error("读取本地服务超时");
      throw new Error(queuedWrite ? "等待任务确认超时，操作可能已生效" : "等待操作确认超时，请核对最新状态。");
    }
    throw error;
  }
}
