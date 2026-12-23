import { useCallback, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { useSnapshot } from "./api";
import { Contests } from "./Contests";
import { Analytics } from "./Analytics";
import type { FollowUpLocation } from "./FollowUps";
import { Records, initialFilter } from "./Records";
import { Coverage, PracticeList } from "./Practice";
import { SyncPanel } from "./SyncPanel";
import { ModelSettings, SourceAuthorization } from "./Settings";
import { useDashboard } from "./useDashboard";
import { PracticeClock, TimerReminders, useNotifications } from "./PracticeClock";
import type { Session } from "./practiceSession";
import "./style.css";

function App() {
  const { data, revision, takenAt, busy, action, error, clearError } = useDashboard();
  const [handle, setHandle] = useState("");
  const [section, setSection] = useState<"practice" | "records" | "contests" | "analytics">("practice");
  const [recordFilter, setRecordFilter] = useState(initialFilter);
  const [selected, setSelected] = useState<string | null>(null);
  const [reviewPosition, setReviewPosition] = useState<number | null>(null);
  const [followUpReturn, setFollowUpReturn] = useState<FollowUpLocation | null>(null);
  const { notificationPermission, enableNotification } = useNotifications();
  const archiveId = selected && selected !== data?.session?.id ? selected : null;
  const archive = useSnapshot<Session>(section === "practice" && archiveId
    ? `/api/practice?id=${encodeURIComponent(archiveId)}` : null, revision);
  const session = archiveId ? archive.data : data?.session;
  const activeSession = data?.session?.end === null ? data.session : null;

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
  const notice = error || data?.job.error || (data?.ready && data.sync.submissions?.status === "failed"
    ? "最近一次提交同步失败，推荐和统计可能缺少最新记录。请重试同步。" : "");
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
      <PracticeClock takenAt={takenAt} running={!!activeSession?.items.some(item => item.running)}>
        <header className="page-header">
          <div><h1>{{practice: "练习工作台", records: "历史记录", analytics: "学习分析", contests: "比赛列表"}[section]}</h1>
            {section !== "contests" && data?.profile && <p className="profile"><strong>@{data.profile.handle}</strong><span>{data.profile.rating ?? "未定级"} rating</span>
              {data.profile.maxRating !== null && <span>峰值 {data.profile.maxRating}</span>}</p>}</div>
          {section !== "contests" && data?.profile && <button className="button" disabled={busy || data.job.running} onClick={() => void action("/api/sync", {})}>
            {data.job.running ? "同步中…" : "同步 Codeforces"}</button>}
        </header>

        {notice && <p className="notice" role="alert">{notice}</p>}
        <TimerReminders session={activeSession} busy={busy} permission={notificationPermission}
          acknowledge={(id, position) => void action("/api/practice/action", { id, position, action: "acknowledgeReminder" })}/>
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
                  {session && <PracticeList key={session.id} session={session} revision={practiceRevision} busy={busy}
                    reviewModel={{ source: data.reviewModel, name: data.reviewModelName }} reviewPosition={reviewPosition}
                    reviewBack={reviewBack}
                    notificationPermission={notificationPermission} enableNotification={() => void enableNotification()}
                    onAction={(step, position, expectLast) =>
                      action("/api/practice/action", { id: session.id, action: step, position, expectLast })} />}
                </>}
            </div>
            <aside className="right-column">
              <Coverage bound={!!data.profile} revision={practiceRevision} />
              {data.profile && <SyncPanel sync={data.sync} sourceConfigured={data.sourceConfigured}
                onMissing={() => showRecords({ ...initialFilter, type: "submissions", source: "missing" })} />}
              {data.profile && <SourceAuthorization configured={data.sourceConfigured}
                onAuthorize={(key, secret) => action("/api/sources", { key, secret })} />}
              <ModelSettings model={{ source: data.reviewModel, name: data.reviewModelName }} busy={busy}
                onBind={(key) => action("/api/review-model", { action: "bind", key })}
                onUnbind={() => action("/api/review-model", { action: "unbind" })} />
            </aside>
          </div>}
      </PracticeClock>
    </main>
  </div>;
}

createRoot(document.getElementById("root")!).render(<App />);
