import { problemUrl, useSnapshot } from "./api";
import { Assist } from "./Assist";
import { PracticeFeedback } from "./PracticeFeedback";
import { Review, type ModelSelection, type ReviewBack } from "./Review";
import { elapsedAt, topicLabels as labels, type Dashboard, type Scope, type Session, type SyncState } from "./useDashboard";

type Topic = { name: string; covered: boolean; available: "near" | "far" | "none"; distance?: number | null };
type CoverageData = { start: string; end: string; target: number; topics: Topic[] };
const scopes: Record<Scope, string> = { profile: "账户", rating: "比赛历史", catalog: "题库", submissions: "提交记录", sources: "提交源码" };
const cnTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const timeLabel = (seconds: number) => cnTime.format(seconds * 1000);

function duration(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, "0")).join(":");
}

export function Coverage({ bound, revision }: { bound: boolean; revision: string }) {
  const { data, error, retry } = useSnapshot<CoverageData>(bound ? "/api/coverage" : null, revision);
  const heading = <div className="section-heading"><h2>算法主题覆盖</h2><span className="period-label">14 天周期</span></div>;
  const warning = error && <p className="notice" role="alert">{error} <button className="button small" onClick={retry}>重试</button></p>;
  if (bound && !data) return <section className="panel coverage" aria-label="算法主题覆盖">
    {heading}
    {warning || <p className="muted" role="status">正在计算主题覆盖…</p>}
  </section>;
  const topics = data?.topics ?? Object.keys(labels).map((name) => ({ name, covered: false, available: "none" } as Topic));
  const count = topics.filter((topic) => topic.covered).length;
  return <section className="panel coverage" aria-label="算法主题覆盖">
    {heading}
    {warning}
    <div className="coverage-value"><strong>{count}</strong><span> / {topics.length} 个主题</span></div>
    <div className="meter" role="progressbar" aria-label="已推荐主题" aria-valuemin={0} aria-valuemax={topics.length} aria-valuenow={count}>
      {topics.map((topic) => <span key={topic.name} className={topic.covered ? "filled" : ""} />)}
    </div>
    <p className="muted coverage-date">{data ? `${data.start} 至 ${data.end} · 北京时间` : "绑定账号后开始计算周期"}</p>
    {data && <p className="muted coverage-date">下组预计难度 {data.target} · 优先补齐相差 200 分以内的主题</p>}
    <ul className="topics">
      {topics.map((topic) => <li key={topic.name} className={topic.covered ? "done" : ""}>
        <span className="topic-dot" aria-hidden="true">{topic.covered ? "✓" : ""}</span>
        <span title={topic.name}>{labels[topic.name] ?? topic.name}</span>
        <small>{topic.covered ? "已推荐" : !data || topic.available === "near" ? "待补齐"
          : topic.available === "far" ? `最近相差 ${topic.distance} 分` : "±600 内无题"}</small>
      </li>)}
    </ul>
  </section>;
}

export function SyncPanel({ data }: { data: Dashboard }) {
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

function Recommendation({ session }: { session: Session }) {
  if (!session.recommendation) return null;
  const { base, sample, easy, blocked, reinforcement } = session.recommendation;
  const change = session.target - base;
  const focus = session.items[0];
  const adjustment = change > 0 ? "上调 100" : change < 0 ? "下调 100" : "保持不变";
  return <details className="recommendation">
    <summary>本组推荐依据 · 难度{adjustment}</summary>
    <p>以 {base} 为基准，{sample > 0
      ? <>最近 {sample} 道难度相差不超过 200 的题中，{easy} 道一次通过，{blocked} 道遇到困难。</>
      : "暂时没有难度相差不超过 200 的有效记录。"}</p>
    <p>{sample < 5 ? "有效样本不足 5 道，沿用基准难度。"
      : change > 0 ? "一次通过率达到 70%，本组增加一点挑战。"
      : change < 0 ? "至少一半题目遇到困难，本组降低难度。"
      : base === 800 && blocked * 2 >= sample ? "已达到最低推荐难度 800。"
      : "近期表现未触发难度调整。"}</p>
    {session.recommendation.feedback?.retry ? <p>第 1 题是「{focus.focusSkillLabel}」的替换练习，本次之后不会自动连续换题。</p>
      : focus?.focusTopic ? <p>第 1 题针对复盘中的{focus.focusSkillLabel ? "考点" : "主题"}「{focus.focusSkillLabel || labels[focus.focusTopic] || focus.focusTopic}」补练。</p>
      : reinforcement && <p>近期有 {reinforcement.sample} 道题涉及{reinforcement.skill ? "考点" : "主题"}「{focus?.focusSkillLabel ?? labels[reinforcement.topic] ?? reinforcement.topic}」，其中 {reinforcement.blocked} 道遇到困难，安排第 1 题巩固。</p>}
    <ol className="recommendation-items">
      {session.items.map(item => {
        const delta = item.rating - session.target;
        const topic = item.coverageTopic;
        return <li key={item.position}>
          <strong>{item.contest}{item.index}</strong>
          <span>{delta === 0 ? "目标难度" : `难度 ${delta > 0 ? "+" : ""}${delta}`}</span>
          {topic && <span>{item.newTags.includes(topic) ? "补齐" : "主分类"} · {labels[topic] ?? topic}</span>}
          {!!item.skillLabels?.length && <span>考点 · {item.skillLabels.join("、")}</span>}
        </li>;
      })}
    </ol>
    <small>主动跳过或至少 3 次有效提交后仍未通过，记为遇到困难。每题只统计一次。</small>
  </details>;
}

export function PracticeList({ session, revision, takenAt, now, busy, onAction, notificationPermission, enableNotification,
  reviewModel, reviewPosition, reviewBack }: {
  session: Session; revision: string; takenAt: number; now: number; busy: boolean;
  reviewPosition: number | null;
  reviewBack: ReviewBack;
  reviewModel: ModelSelection;
  onAction: (action: string, position?: number, expectLast?: boolean) => Promise<boolean>;
  notificationPermission: NotificationPermission | "unavailable";
  enableNotification: () => void;
}) {
  const solved = session.items.filter(item => item.acceptedAt !== null).length;
  const skipped = session.items.filter(item => item.skipped && item.acceptedAt === null).length;
  const lastRemaining = solved + skipped === session.items.length - 1;
  const totalSeconds = session.items.reduce((total, item) => total + elapsedAt(item, takenAt, now), 0);
  return <section className="practice-list" aria-label="练习题目">
    <div className="list-heading">
      <div><h2>{session.end === null ? "当前练习" : "练习详情"}</h2>
        <p className="muted">{timeLabel(session.start)} · 目标难度 {session.target}</p>
        <p className="practice-progress">已通过 {solved}/{session.items.length}{skipped > 0 && ` · 已跳过 ${skipped} 题`} · 累计用时 {duration(totalSeconds)}</p></div>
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
    <Recommendation session={session} />
    {session.items.map((item) => {
      const seconds = elapsedAt(item, takenAt, now);
      const canPractice = session.end === null && item.acceptedAt === null;
      const openProblem = () => { if (canPractice && !item.skipped && !item.running) void onAction("start", item.position); };
      return <article key={item.position} className={item.running ? "panel problem timing" : "panel problem"}>
        <div className="problem-head">
          <div><div className="problem-code">{item.contest}{item.index} <span>·</span> {item.rating} rating</div>
            <a href={problemUrl(item.contest, item.index)} target="_blank" rel="noreferrer"
              onClick={openProblem} onAuxClick={(event) => { if (event.button === 1) openProblem(); }}>{item.title}</a></div>
          {item.acceptedAt !== null ? <span className="pill ac" title={timeLabel(item.acceptedAt)}>AC</span>
            : item.skipped ? <span className="pill">已跳过</span>
            : item.running ? <span className="pill timing-label">计时中</span> : null}
        </div>
        <div className="problem-tags">
          {item.position === 1 && session.recommendation?.reinforcement && <span className="focus-tag">
            近期巩固 · {item.focusSkillLabel ?? labels[session.recommendation.reinforcement.topic] ?? session.recommendation.reinforcement.topic}
          </span>}
          {item.focusTopic && <span className="focus-tag">
            {item.focusSkillLabel ? `${session.recommendation?.feedback?.retry ? "换题巩固" : "考点补练"} · ${item.focusSkillLabel}`
              : `同主题练习 · ${labels[item.focusTopic] ?? item.focusTopic}`}
          </span>}
          {item.tags.map((tag) => {
            const newlyCovered = item.newTags.includes(tag);
            return <span key={tag} className={newlyCovered ? "new-tag" : ""} title={newlyCovered ? "本题补齐的主题" : tag}>
              {newlyCovered ? "+ " : ""}{labels[tag] ?? tag}
            </span>;
          })}
        </div>
        {item.position === 1 && session.recommendation?.feedback &&
          <PracticeFeedback feedback={session.recommendation.feedback} rating={item.rating} />}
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
            {canPractice && !item.skipped && <button className="button small subtle" disabled={busy}
              title="停止本题计时，推荐时会记为遇到困难" onClick={() => {
                if (lastRemaining && !window.confirm("跳过最后一道题会结束本组，结束后无法撤销跳过。确认继续？")) return;
                void onAction("skip", item.position, lastRemaining);
              }}>{lastRemaining ? "跳过并结束本组" : "跳过本题"}</button>}
            {canPractice && <button className="button small" disabled={busy}
              onClick={() => void onAction(item.skipped ? "undoSkip" : item.running ? "pause" : "start", item.position)}>
              {item.skipped ? "撤销跳过" : item.running ? "暂停" : seconds ? "继续计时" : "开始计时"}</button>}
          </div>
        </div>
        <Assist key={session.id+"/"+item.position} id={session.id} position={item.position} nextModel={reviewModel} />
        <Review id={session.id} position={item.position} contest={item.contest} nextModel={reviewModel} revision={revision}
          draftKey={`cf-review:${session.start}:${session.id}:${item.position}:${item.contest}${item.index}`}
          back={item.position === reviewPosition ? reviewBack : undefined}/>
      </article>;
    })}
  </section>;
}
