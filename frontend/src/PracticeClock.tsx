import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { overdueItems, type Item, type Session } from "./practiceSession";

// Only elapsed labels and the reminder monitor subscribe to ticks.
const Clock = createContext(0);

export function PracticeClock({ takenAt, running, children }: {
  takenAt: number; running: boolean; children: ReactNode;
}) {
  const [now, setNow] = useState(takenAt);
  useEffect(() => {
    if (!running) return;
    let timer: number;
    function tick() {
      const time = performance.now();
      setNow(time);
      timer = window.setTimeout(tick, 1000 - ((time - takenAt) % 1000));
    }
    tick();
    return () => window.clearTimeout(timer);
  }, [takenAt, running]);
  const delta = running ? Math.max(0, Math.floor((now - takenAt) / 1000)) : 0;
  return <Clock.Provider value={delta}>{children}</Clock.Provider>;
}

function duration(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, "0")).join(":");
}

export function Elapsed({ items }: { items: Item[] }) {
  const delta = useContext(Clock);
  return duration(items.reduce((sum, item) => sum + item.elapsed + (item.running ? delta : 0), 0));
}

export function useNotifications() {
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | "unavailable">(
    () => typeof Notification === "undefined" ? "unavailable" : Notification.permission,
  );
  async function enableNotification() {
    try {
      setNotificationPermission(await Notification.requestPermission());
    } catch {
      setNotificationPermission("unavailable");
    }
  }

  return { notificationPermission, enableNotification };
}

export function TimerReminders({ session: activeSession, busy, permission, acknowledge }: {
  session: Session | null; busy: boolean; permission: NotificationPermission | "unavailable";
  acknowledge: (id: string, position: number) => void;
}) {
  const overdue = overdueItems(activeSession, useContext(Clock));
  const [pageVisible, setPageVisible] = useState(() => !document.hidden && document.hasFocus());
  const notified = useRef(new Set<string>());

  useEffect(() => {
    const updateVisibility = () => setPageVisible(!document.hidden && document.hasFocus());
    document.addEventListener("visibilitychange", updateVisibility);
    window.addEventListener("focus", updateVisibility);
    window.addEventListener("blur", updateVisibility);
    return () => {
      document.removeEventListener("visibilitychange", updateVisibility);
      window.removeEventListener("focus", updateVisibility);
      window.removeEventListener("blur", updateVisibility);
    };
  }, []);

  useEffect(() => {
    document.title = overdue.length ? "已用时 30 分钟 · Codeforces 刷题指南" : "Codeforces 刷题指南";
    if (pageVisible || permission !== "granted" || !activeSession) return;

    for (const item of overdue) {
      const key = `cf-reminder:${activeSession.id}:${activeSession.start}:${item.position}`;
      if (notified.current.has(key)) continue;
      notified.current.add(key);
      try {
        if (localStorage.getItem(key)) continue;
      } catch { /* The current tab still deduplicates notifications. */ }
      try {
        const notice = new Notification("这道题已累计用时 30 分钟", { body: item.title, tag: key });
        notice.onclick = () => { window.focus(); notice.close(); };
        localStorage.setItem(key, "sent");
      } catch { /* The in-page reminder is available regardless of notification support. */ }
    }
  }, [activeSession, permission, overdue, pageVisible]);

  if (!activeSession || !overdue.length) return null;
  return <div className="timer-reminders">
    {overdue.map((item) => <section className="timer-reminder" key={item.position}>
      <div role="status"><strong>这道题已累计用时 30 分钟</strong><p>{item.title}</p></div>
      <button className="button small" disabled={busy} onClick={() => acknowledge(activeSession.id, item.position)}>知道了</button>
    </section>)}
  </div>;
}
