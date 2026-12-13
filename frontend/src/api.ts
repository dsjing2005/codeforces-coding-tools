import { useEffect } from "react";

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

export async function call<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(path, body === undefined ? { cache: "no-store", signal: AbortSignal.timeout(15000) } : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json().catch((error) => {
    if (error instanceof SyntaxError) throw new Error(`服务返回了无效数据（HTTP ${response.status}）`);
    throw error;
  });
  if (!response.ok) throw new Error(result?.error ?? `请求失败（HTTP ${response.status}）`);
  return result as T;
}
