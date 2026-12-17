import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { call, usePolling } from "./api";
import { Contests } from "./Contests";
import { Analytics } from "./Analytics";
import { Assist } from "./Assist";
import { ModelSettings, Review, SourceAuthorization, type ModelSelection, type ReviewModel } from "./Review";
import "./style.css";

type Scope = "profile" | "rating" | "catalog" | "submissions" | "sources";
type Item = {
  position: number; contest: number; index: string; title: string; rating: number;
  tags: string[]; newTags: string[]; skipped: boolean; focusTopic: string | null;
  focusSkillLabel: string | null;
  focusRationale: string | null; focusReference: string | null; focusRequirement: string | null;
  focusMistake: string | null;
  reminderAcknowledged: boolean;
  acceptedAt: number | null; attempts: number; elapsed: number; running: boolean;
};
type Session = {
  id: string; target: number; start: number; period: string; end: number | null;
  reminderAfter: number; items: Item[];
};
type History = Pick<Session, "id" | "start" | "end" | "target">;
type SyncState = {
  status: "idle" | "running" | "ready" | "failed"; success: number | null; error: string | null;
  checkpoint?: { complete?: boolean; offset?: number; catchUp?: boolean };
};
type Topic = { name: string; covered: boolean; available: "near" | "far" | "none" };
type Dashboard = {
  sourceConfigured: boolean;
  reviewModel: ReviewModel;
  reviewModelName: string;
  profile: { handle: string; rating: number | null; maxRating: number | null } | null;
  ready: boolean; job: { running: boolean; error: string };
  coverage: { start: string; end: string; topics: Topic[] } | null;
  sync: Partial<Record<Scope, SyncState | null>>;
  session: Session | null;
  history: History[];
  ratings: { id: number; name: string; rank: number; old: number; new: number; at: number }[];
  submissions: { id: string; contest: number | null; index: string | null; title: string | null;
    language: string; verdict: string | null; at: number }[];
};
const scopes: Record<Scope, string> = { profile: "账户", rating: "比赛历史", catalog: "题库", submissions: "提交记录", sources: "提交源码" };
const labels: Record<string, string> = {
  implementation: "模拟与实现", math: "数学", greedy: "贪心", "brute force": "枚举",
  sortings: "排序", "binary search": "二分查找", "two pointers": "双指针",
  "data structures": "数据结构", dp: "动态规划", graphs: "图论",
  "dfs and similar": "深度优先搜索", strings: "字符串", "number theory": "数论", combinatorics: "组合数学",
};
const verdictLabels: Record<string, string> = {
  OK: "AC", TESTING: "判定中", WRONG_ANSWER: "答案错误", TIME_LIMIT_EXCEEDED: "超时",
  RUNTIME_ERROR: "运行错误", COMPILATION_ERROR: "编译错误", MEMORY_LIMIT_EXCEEDED: "超内存",
  SKIPPED: "跳过", CHALLENGED: "被 Hack", PARTIAL: "部分通过",
};
const cnTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const timeLabel = (seconds: number) => cnTime.format(seconds * 1000);
const problemUrl = (contest: number, index: string) =>
  `https://codeforces.com/problemset/problem/${contest}/${encodeURIComponent(index)}`;

function duration(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, "0")).join(":");
}

function elapsedAt(item: Item, takenAt: number, now: number) {
  return item.elapsed + (item.running ? Math.max(0, Math.floor((now - takenAt) / 1000)) : 0);
}

function Coverage({ data }: { data: Dashboard["coverage"] }) {
  const topics = data?.topics ?? Object.keys(labels).map((name) => ({ name, covered: false, available: "none" } as Topic));
  const count = topics.filter((topic) => topic.covered).length;
  return <section className="panel coverage" aria-label="算法主题覆盖">
    <div className="section-heading"><h2>算法主题覆盖</h2><span className="period-label">14 天周期</span></div>
    <div className="coverage-value"><strong>{count}</strong><span> / {topics.length} 个主题</span></div>
    <div className="meter" role="progressbar" aria-label="已推荐主题" aria-valuemin={0} aria-valuemax={topics.length} aria-valuenow={count}>
      {topics.map((topic) => <span key={topic.name} className={topic.covered ? "filled" : ""} />)}
    </div>
    <p className="muted coverage-date">{data ? `${data.start} 至 ${data.end} · 北京时间` : "绑定账号后开始计算周期"}</p>
    <ul className="topics">
      {topics.map((topic) => <li key={topic.name} className={topic.covered ? "done" : ""}>
        <span className="topic-dot" aria-hidden="true">{topic.covered ? "✓" : ""}</span>
        <span title={topic.name}>{labels[topic.name] ?? topic.name}</span>
        <small>{topic.covered ? "已推荐" : !data || topic.available === "near" ? "待补齐"
          : topic.available === "far" ? "扩大到 ±600 有题" : "暂无可用题"}</small>
      </li>)}
    </ul>
  </section>;
}

function SyncPanel({ data }: { data: Dashboard }) {
  const stateLabel: Record<SyncState["status"], string> = {
    idle: "待同步", running: "同步中", ready: "已同步", failed: "同步失败",
  };
  return <section className="panel sync-panel">
    <h2>同步状态</h2>
    <ul className="sync-list">
      {(Object.keys(scopes) as Scope[]).filter((scope) => scope !== "sources" || data.sourceConfigured).map((scope) => {
        const state = data.sync[scope];
        const checkpoint = state?.checkpoint;
        const detail = state?.error || ((scope === "submissions" || scope === "sources") && state?.status === "running" && !checkpoint?.complete
          ? checkpoint?.catchUp ? "正在追平新增提交" : checkpoint?.offset ? `正在导入历史记录，已扫描约 ${checkpoint.offset - 1} 条` : "正在拉取最近提交"
          : state?.success ? `上次成功 ${timeLabel(state.success)}` : "");
        return <li key={scope}><div><span>{scopes[scope]}</span><span className={`sync-status ${state?.status ?? "idle"}`}>
          {stateLabel[state?.status ?? "idle"]}</span></div>
          {detail && <small className="muted">{detail}</small>}
        </li>;
      })}
    </ul>
  </section>;
}

function PracticeList({ session, takenAt, now, busy, onAction, notificationPermission, enableNotification, reviewModel }: {
  session: Session; takenAt: number; now: number; busy: boolean;
  reviewModel: ModelSelection;
  onAction: (action: string, position?: number) => Promise<boolean>;
  notificationPermission: NotificationPermission | "unavailable";
  enableNotification: () => void;
}) {
  return <section className="practice-list" aria-label="练习题目">
    <div className="list-heading">
      <div><h2>{session.end === null ? "当前练习" : "练习详情"}</h2>
        <p className="muted">{timeLabel(session.start)} · 目标难度 {session.target}</p></div>
      {session.end === null
        ? <div className="action-inline">
          {notificationPermission === "default" && <button className="button subtle"
            title="切到其他标签页时也能收到 30 分钟提醒" onClick={enableNotification}>开启桌面提醒</button>}
          <button className="button subtle" disabled={busy} onClick={() => {
            if (window.confirm("结束本组并停止计时？")) void onAction("end");
          }}>结束本组</button>
        </div>
        : <span className="pill">已结束</span>}
    </div>
    {session.items.map((item) => {
      const seconds = elapsedAt(item, takenAt, now);
      const canPractice = session.end === null && item.acceptedAt === null;
      const openProblem = () => { if (canPractice && !item.skipped && !item.running) void onAction("start", item.position); };
      return <article key={item.position} className="panel problem">
        <div className="problem-head">
          <div><div className="problem-code">{item.contest}{item.index} <span>·</span> {item.rating} rating</div>
            <a href={problemUrl(item.contest, item.index)} target="_blank" rel="noreferrer"
              onClick={openProblem} onAuxClick={(event) => { if (event.button === 1) openProblem(); }}>{item.title}</a></div>
          {item.acceptedAt !== null ? <span className="pill ac" title={timeLabel(item.acceptedAt)}>AC</span>
            : item.skipped ? <span className="pill">已跳过</span> : null}
        </div>
        <div className="problem-tags">
          {item.focusTopic && <span className="focus-tag">
            {item.focusSkillLabel ? `考点补练 · ${item.focusSkillLabel}`
              : `同主题练习 · ${labels[item.focusTopic] ?? item.focusTopic}`}
          </span>}
          {item.tags.map((tag) => {
            const newlyCovered = item.newTags.includes(tag);
            return <span key={tag} className={newlyCovered ? "new-tag" : ""} title={newlyCovered ? "本题补齐的主题" : tag}>
              {newlyCovered ? "+ " : ""}{labels[tag] ?? tag}
            </span>;
          })}
        </div>
        {item.focusRequirement && <p className="muted">练习要求　{item.focusRequirement}</p>}
        {item.focusMistake && <p className="muted">易错点　{item.focusMistake}</p>}
        {item.focusRationale && <details className="review-materials">
          <summary>查看补练依据</summary>
          <p>{item.focusRationale}</p>
          {item.focusReference && <p><a href={item.focusReference} target="_blank" rel="noreferrer">查看题目参考</a></p>}
        </details>}
        <div className="problem-controls">
          <div className="metrics-inline"><span className={item.running ? "running time" : "time"}>{duration(seconds)}</span>
            <span className="muted">{item.attempts} 次提交</span></div>
          <div className="action-inline">
            {canPractice && <button className="button small subtle" disabled={busy || (!item.skipped && !item.running)}
              onClick={() => void onAction(item.skipped ? "undoSkip" : "pause", item.position)}>
              {item.skipped ? "撤销跳过" : "暂停"}</button>}
          </div>
        </div>
        <Assist key={session.id+"/"+item.position} id={session.id} position={item.position} nextModel={reviewModel} />
        <Review id={session.id} position={item.position} contest={item.contest} nextModel={reviewModel} />
      </article>;
    })}
  </section>;
}

function Records({ data, onChoose }: { data: Dashboard; onChoose: (id: string) => void }) {
  const [tab, setTab] = useState<"sessions" | "ratings" | "submissions">("sessions");
  return <section className="panel records">
    <div className="section-heading"><h2>历史记录</h2></div>
    <div className="tabs" aria-label="记录类型">
      {([["sessions", "练习"], ["ratings", "比赛"], ["submissions", "提交"]] as const).map(([key, label]) =>
        <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}
    </div>
    {tab === "sessions" && (data.history.length ? <div className="record-list">
      {data.history.map((entry) => <button className="record-button" key={entry.id} onClick={() => onChoose(entry.id)}>
        <span><strong>{timeLabel(entry.start)}</strong><small>目标难度 {entry.target}</small></span>
        <span className="pill">{entry.end === null ? "进行中" : "已结束"}</span>
      </button>)}</div> : <p className="muted empty">还没有练习记录。</p>)}
    {tab === "ratings" && (data.ratings.length ? <div className="table-scroll"><table>
      <thead><tr><th>比赛</th><th>排名</th><th>Rating</th></tr></thead>
      <tbody>{data.ratings.map((entry) => <tr key={entry.id}>
        <td><a href={`https://codeforces.com/contest/${entry.id}`} target="_blank" rel="noreferrer">{entry.name}</a>
          <small>{timeLabel(entry.at)}</small></td><td>{entry.rank}</td><td>{entry.old} → {entry.new}</td>
      </tr>)}</tbody></table></div> : <p className="muted empty">暂无已同步的比赛记录。</p>)}
    {tab === "submissions" && (data.submissions.length ? <div className="table-scroll"><table>
      <thead><tr><th>题目</th><th>判定</th><th>时间</th></tr></thead><tbody>
      {data.submissions.map((entry) => <tr key={entry.id}>
        <td>{entry.contest && entry.index ? <a href={problemUrl(entry.contest, entry.index)} target="_blank" rel="noreferrer">
          {entry.title ?? `${entry.contest}${entry.index}`}</a> : (entry.title ?? entry.index ?? "未知题目")}
          <small>{entry.language} · #{entry.id}</small></td>
        <td className={entry.verdict === "OK" ? "accepted" : ""}>
          {entry.verdict ? verdictLabels[entry.verdict] ?? entry.verdict : "判定中"}</td>
        <td>{timeLabel(entry.at)}</td>
      </tr>)}</tbody></table></div> : <p className="muted empty">暂无已同步的提交记录。</p>)}
  </section>;
}

function App() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [handle, setHandle] = useState("");
  const [section, setSection] = useState<"practice" | "records" | "contests" | "analytics">("practice");
  const [historical, setHistorical] = useState<Session | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState("");
  const sequence = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [transportError, setTransportError] = useState("");
  const [takenAt, setTakenAt] = useState(() => performance.now());
  const [now, setNow] = useState(() => performance.now());
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | "unavailable">(
    () => typeof Notification === "undefined" ? "unavailable" : Notification.permission,
  );
  const [pageVisible, setPageVisible] = useState(() => !document.hidden && document.hasFocus());
  const notified = useRef(new Set<string>());
  const archiveId = selected && selected !== data?.session?.id ? selected : null;
  const session = archiveId ? historical : data?.session;
  const activeSession = data?.session?.end === null ? data.session : null;
  const overdue = activeSession?.items.filter((item) =>
    item.acceptedAt === null && !item.skipped && !item.reminderAcknowledged &&
    elapsedAt(item, takenAt, now) >= activeSession.reminderAfter) ?? [];

  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const next = await call<Dashboard>("/api/dashboard");
      if (request !== sequence.current) return;
      setData(next);
      setTakenAt(performance.now());
      setTransportError("");
    } catch (failure) {
      if (request === sequence.current) setTransportError((failure as Error).message);
    }
  }, []);

  usePolling(refresh, 3500);
  useEffect(() => {
    if (!archiveId || section !== "practice") return;
    let active = true;
    let timer: number;
    async function loadArchive(id: string) {
      try {
        const archive = await call<Session>(`/api/practice?id=${encodeURIComponent(id)}`);
        if (!active) return;
        setHistorical(archive);
        setArchiveError("");
      } catch (failure) {
        if (active) setArchiveError((failure as Error).message);
      }
      if (active) timer = window.setTimeout(() => void loadArchive(id), 3500);
    }
    void loadArchive(archiveId);
    return () => { active = false; window.clearTimeout(timer); };
  }, [archiveId, section]);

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

  async function action(path: string, body: object) {
    setBusy(true);
    setError("");
    try {
      const result = await call<Session | { ok: boolean }>(path, body);
      if ("items" in result) {
        if (path === "/api/practice") setSelected(null);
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

  function showSession(id: string | null) {
    setSelected(id);
    setArchiveError("");
    setHistorical(null);
    setSection("practice");
    setError("");
  }

  function bind(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void action("/api/bind", { handle: handle.trim() });
  }

  const active = Boolean(activeSession);
  const notice = error || transportError || (section === "practice" && archiveId && archiveError) || data?.job.error;
  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark" aria-hidden="true">&lt;/&gt;</span>
        <span><strong>刷题指南</strong><small>Codeforces</small></span></div>
      <nav aria-label="主导航">
        <button aria-current={section === "practice" ? "page" : undefined} onClick={() => showSession(null)}>
          <span className="nav-icon" aria-hidden="true">▤</span>练习工作台</button>
        <button aria-current={section === "records" ? "page" : undefined} onClick={() => { setSection("records"); setError(""); }}>
          <span className="nav-icon" aria-hidden="true">◷</span>历史记录</button>
        <button aria-current={section === "analytics" ? "page" : undefined} onClick={() => { setSection("analytics"); setError(""); }}>
          <span className="nav-icon" aria-hidden="true">◈</span>学习分析</button>
        <button aria-current={section === "contests" ? "page" : undefined} onClick={() => { setSection("contests"); setError(""); }}>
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
              lastSync={data.sync.submissions?.success ?? null} />
          : <p className="notice">请先前往练习工作台绑定 Codeforces 账号并同步记录。</p>) :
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
            </section> : section === "records" ? <Records data={data} onChoose={showSession} /> :
              <>
                <section className="panel practice-intro">
                  <div><h2>{selected ? "历史练习" : active ? "继续练习" : "开始一组练习"}</h2>
                    <p>{selected ? "查看本组题目、计时和结果，或补充反馈。"
                      : !data.ready ? "首次同步完成后，可按当前水平推荐四道题。"
                      : active ? "点击题目链接开始计时。单题累计满 30 分钟时会提醒。"
                      : "每组四道题，结合历史表现与本周期未覆盖的主题。"}</p></div>
                  {selected
                    ? <button className="button primary" onClick={() => showSession(null)}>返回工作台</button>
                    : !active && <button className="button primary" disabled={busy || !data.ready}
                      onClick={() => void action("/api/practice", {})}>开始刷题</button>}
                </section>
                {archiveId && !session && !archiveError && <p role="status">正在读取历史练习…</p>}
                {session && <PracticeList key={session.id} session={session} takenAt={takenAt} now={now} busy={busy}
                  reviewModel={{ source: data.reviewModel, name: data.reviewModelName }}
                  notificationPermission={notificationPermission} enableNotification={() => void enableNotification()}
                  onAction={(step, position) =>
                    action("/api/practice/action", { id: session.id, action: step, position })} />}
              </>}
          </div>
          <aside className="right-column">
            <Coverage data={data.coverage} />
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
