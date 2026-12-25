import { useEffect } from "react";

const cnTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export const timeLabel = (seconds: number) => cnTime.format(seconds * 1000);

export function useRefreshAt(seconds: number | null | undefined, refresh: () => void) {
  useEffect(() => {
    if (seconds == null || !Number.isFinite(seconds)) return;
    const timer = window.setTimeout(refresh, Math.max(1000, seconds * 1000 - Date.now() + 1000));
    return () => window.clearTimeout(timer);
  }, [seconds, refresh]);
}
