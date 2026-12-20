import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { useSnapshot } from "./api";
import { Contests } from "./Contests";
import { Analytics } from "./Analytics";
import type { FollowUpLocation } from "./FollowUps";
import { Records, initialFilter } from "./Records";
import { Coverage, PracticeList, SyncPanel } from "./Practice";
import { ModelSettings, SourceAuthorization } from "./Review";
import { elapsedAt, useDashboard, type Session } from "./useDashboard";
import "./style.css";

function App() {
  const { data, revision, takenAt, busy, action, error, clearError } = useDashboard();
  const [handle, setHandle] = useState("");
  const [section, setSection] = useState<"practice" | "records" | "contests" | "analytics">("practice");
  const [recordFilter, setRecordFilter] = useState(initialFilter);
  const [selected, setSelected] = useState<string | null>(null);
  const [reviewPosition, setReviewPosition] = useState<number | null>(null);
  const [followUpReturn, setFollowUpReturn] = useState<FollowUpLocation | null>(null);
  const [now, setNow] = useState(() => performance.now());
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | "unavailable">(
    () => typeof Notification === "undefined" ? "unavailable" : Notification.permission,
  );
  const [pageVisible, setPageVisible] = useState(() => !document.hidden && document.hasFocus());
  const notified = useRef(new Set<string>());
  const archiveId = selected && selected !== data?.session?.id ? selected : null;
  const archive = useSnapshot<Session>(section === "practice" && archiveId
    ? `/api/practice?id=${encodeURIComponent(archiveId)}` : null, revision);
  const session = archiveId ? archive.data : data?.session;
  const activeSession = data?.session?.end === null ? data.session : null;
  const overdue = activeSession?.items.filter((item) =>
    item.acceptedAt === null && !item.skipped && !item.reminderAcknowledged &&
    elapsedAt(item, takenAt, now) >= activeSession.reminderAfter) ?? [];

  const running = activeSession?.items.some(item => item.running);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(performance.now()), 500);
    return () => window.clearInterval(timer);
  }, [running]);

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
    if (pageVisible || notificationPermission !== "granted" || !activeSession) return;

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
  }, [activeSession, notificationPermission, overdue, pageVisible]);

  async function enableNotification() {
    try {
      setNotificationPermission(await Notification.requestPermission());
    } catch {
      setNotificationPermission("unavailable");
    }
  }

  const showSession = useCallback((id: string | null, position?: number, from?: FollowUpLocation) => {
    setSelected(id === activeSession?.id && !position ? null : id);
    setReviewPosition(position ?? null);
    setFollowUpReturn(from ?? null);
    setSection("practice");
    clearError();
    window.scrollTo(0, 0);
  }, [activeSession?.id, clearError]);

  const showRecords = useCallback((filter: typeof initialFilter) => {
    setRecordFilter(filter);
    setSection("records");
    clearError();
    window.scrollTo(0, 0);
  }, [clearError]);

  const showSubmissions = useCallback((day: string) =>
    showRecords({ ...initialFilter, type: "submissions", day }), [showRecords]);
  const showBacklog = useCallback((topic: string) =>
    showRecords({ ...initialFilter, type: "backlog", topic }), [showRecords]);

  function returnToRecords() { showRecords(recordFilter); }

  function bind(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void action("/api/bind", { handle: handle.trim() });
  }

  const active = Boolean(activeSession);
  const notice = error || data?.job.error;
  const practiceRevision = [revision, data?.session?.id, data?.session?.end,
    data?.session?.items.filter(item => item.skipped).map(item => item.position).join(",")].join("/");
  const reviewBack = followUpReturn
    ? { label: "返回补练追踪", action: () => { setSection("analytics"); clearError(); } }
    : { label: reviewPosition ? "返回复盘列表" : "返回记录", action: returnToRecords };
  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark" aria-hidden="true">&lt;/&gt;</span>
        <span><strong>刷题指南</strong><small>Codeforces</small></span></div>
      <nav aria-label="主导航">
        <button aria-current={section === "practice" ? "page" : undefined} onClick={() => showSession(null)}>
          <span className="nav-icon" aria-hidden="true">▤</span>练习工作台</button>
        <button aria-current={section === "records" ? "page" : undefined} onClick={returnToRecords}>
          <span className="nav-icon" aria-hidden="true">◷</span>历史记录</button>
        <button aria-current={section === "analytics" ? "page" : undefined} onClick={() => {
          setFollowUpReturn(null); setSection("analytics"); clearError();
        }}>
          <span className="nav-icon" aria-hidden="true">◈</span>学习分析</button>
        <button aria-current={section === "contests" ? "page" : undefined} onClick={() => { setSection("contests"); clearError(); }}>
          <span className="nav-icon" aria-hidden="true">⚑</span>比赛列表</button>
      </nav>
      <div className="sidebar-footer"><span>本地工作区</span><span className="local-marker" aria-hidden="true" /></div>
    </aside>

    <main className="workspace">
      <header className="page-header">
        <div><h1>{{practice: "练习工作台", records: "历史记录", analytics: "学习分析", contests: "比赛列表"}[section]}</h1>
          {section !== "contests" && data?.profile && <p className="profile"><strong>@{data.profile.handle}</strong><span>{data.profile.rating ?? "未定级"} rating</span>
            {data.profile.maxRating !== null && <span>峰值 {data.profile.maxRating}</span>}</p>}</div>
        {section !== "contests" && data?.profile && <button className="button" disabled={busy || data.job.running} onClick={() => void action("/api/sync", {})}>
          {data.job.running ? "同步中…" : "同步 Codeforces"}</button>}
      </header>

      {notice && <p className="notice" role="alert">{notice}</p>}
      {activeSession && overdue.length > 0 && <div className="timer-reminders">
        {overdue.map((item) => <section className="timer-reminder" key={item.position}>
          <div role="status"><strong>这道题已累计用时 30 分钟</strong><p>{item.title}</p></div>
          <button className="button small" disabled={busy} onClick={() => void action("/api/practice/action", {
            id: activeSession.id, action: "acknowledgeReminder", position: item.position,
          })}>知道了</button>
        </section>)}
      </div>}
      {section === "contests" ? <Contests /> : !data ? <p className="muted" role="status">正在连接本地服务…</p> :
        section === "analytics" ? (data.profile
          ? <Analytics syncing={data.job.running} ready={data.ready}
              revision={practiceRevision} onViewDay={showSubmissions} onViewBacklog={showBacklog}
              restore={followUpReturn} onOpenFollowUp={showSession} />
          : <p className="notice">请先前往练习工作台绑定 Codeforces 账号并同步记录。</p>) :
        section === "records" && data.profile ?
          <Records filter={recordFilter} onFilter={setRecordFilter} onChoose={showSession}
            revision={practiceRevision} /> :
        <div className="dashboard">
          <div className="main-column">
            {!data.profile ? <section className="panel welcome">
              <div className="welcome-content"><h2>绑定 Codeforces 账号</h2>
                <p>同步公开的比赛和提交记录，开始每组四题的练习。</p>
                <form onSubmit={bind}>
                  <label htmlFor="handle">Codeforces handle</label>
                  <div className="bind-row"><input id="handle" value={handle} onChange={(event) => setHandle(event.target.value)}
                    placeholder="例如 tourist" required maxLength={30} autoComplete="off" spellCheck={false} />
                    <button className="button primary" disabled={!handle.trim() || busy || data.job.running}>
                      {data.job.running ? "正在同步…" : "绑定并同步"}</button></div>
                </form>
              </div>
            </section> :
              <>
                <section className="panel practice-intro">
                  <div><h2>{reviewPosition ? "查看复盘" : selected ? "历史练习" : active ? "继续练习" : "开始一组练习"}</h2>
                    <p>{selected ? "查看本组题目、计时和结果，或补充反馈。"
                      : !data.ready ? "首次同步完成后，可按当前水平推荐四道题。"
                      : active ? "点击题目链接开始计时。单题累计满 30 分钟时会提醒。"
                      : "每组四道题，结合历史表现与本周期未覆盖的主题。"}</p></div>
                  {selected
                    ? <div className="action-inline">
                        <button className="button" onClick={reviewBack.action}>{reviewBack.label}</button>
                        <button className="button primary" onClick={() => showSession(null)}>返回工作台</button>
                      </div>
                    : !active && <button className="button primary" disabled={busy || !data.ready}
                      onClick={() => void action("/api/practice", {})}>开始刷题</button>}
                </section>
                {archive.error && <p className="notice" role="alert">{archive.error} <button className="button small" onClick={archive.retry}>重试</button></p>}
                {archiveId && !session && !archive.error && <p role="status">正在读取历史练习…</p>}
                {session && <PracticeList key={session.id} session={session} revision={practiceRevision} takenAt={takenAt} now={now} busy={busy}
                  reviewModel={{ source: data.reviewModel, name: data.reviewModelName }} reviewPosition={reviewPosition}
                  reviewBack={reviewBack}
                  notificationPermission={notificationPermission} enableNotification={() => void enableNotification()}
                  onAction={(step, position, expectLast) =>
                    action("/api/practice/action", { id: session.id, action: step, position, expectLast })} />}
              </>}
          </div>
          <aside className="right-column">
            <Coverage bound={!!data.profile} revision={practiceRevision} />
            {data.profile && <SyncPanel data={data} />}
            {data.profile && <SourceAuthorization configured={data.sourceConfigured}
              onAuthorize={(key, secret) => action("/api/sources", { key, secret })} />}
            <ModelSettings model={{ source: data.reviewModel, name: data.reviewModelName }} busy={busy}
              onBind={(key) => action("/api/review-model", { action: "bind", key })}
              onUnbind={() => action("/api/review-model", { action: "unbind" })} />
          </aside>
        </div>}
    </main>
  </div>;
}

createRoot(document.getElementById("root")!).render(<App />);
