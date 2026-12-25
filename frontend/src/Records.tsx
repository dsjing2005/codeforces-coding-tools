import { memo, useEffect } from "react";
import { problemUrl, useSnapshot } from "./api";
import { reviewStates } from "./reviewState";
import { topicLabels } from "./topics";

type Practice = { id: string; start: number; end: number | null; target: number; codes: string[] };
type Rating = { id: number; name: string; rank: number; old: number; new: number; at: number };
type ReviewEntry = {
  id: string; position: number; code: string; title: string; at: number;
  state: keyof typeof reviewStates | "notes"; note: string; summary: string | null;
  focusState: "pending" | "confirmed" | "dismissed" | null;
};
type Submission = {
  id: string; contest: number | null; index: string | null; title: string | null;
  language: string; verdict: string | null; at: number; hasSource: boolean;
};
type Unsolved = {
  contest: number; index: string; title: string | null; difficulty: number | null;
  tags: string[]; attempts: number; pending: number; at: number; verdict: string;
};
type Page = { more: boolean } & (
  { type: "backlog"; entries: Unsolved[]; total: number; lastPage: number } |
  { type: "sessions"; entries: Practice[] } |
  { type: "reviews"; entries: ReviewEntry[] } |
  { type: "ratings"; entries: Rating[] } |
  { type: "submissions"; entries: Submission[] }
);
export type RecordFilter = {
  type: Page["type"]; page: number; q: string; day: string; status: string; topic: string; sort: string; source: string;
};
export const initialFilter: RecordFilter = {
  type: "sessions", page: 1, q: "", day: "", status: "", topic: "", sort: "recent", source: "",
};
type ChooseRecord = (id: string, position?: number) => void;

const time = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const verdictLabels: Record<string, string> = {
  OK: "AC", TESTING: "判定中", WRONG_ANSWER: "答案错误", TIME_LIMIT_EXCEEDED: "超时",
  RUNTIME_ERROR: "运行错误", COMPILATION_ERROR: "编译错误", MEMORY_LIMIT_EXCEEDED: "超内存",
  SKIPPED: "跳过", CHALLENGED: "被 Hack", PARTIAL: "部分通过",
};
const placeholders = {
  sessions: "搜索组内题号或题名", ratings: "搜索比赛名称或编号", submissions: "搜索题号、题名或提交编号",
  reviews: "搜索题号、题名、想法或诊断",
  backlog: "搜索待补题号或题名",
};

function RecordList({ page, onChoose }: { page: Page; onChoose: ChooseRecord }) {
  if (page.type === "backlog") return <div className="table-scroll"><table className="submission-records">
    <thead><tr><th>待补题目</th><th>提交情况</th><th>最近有效尝试（北京时间）</th></tr></thead>
    <tbody>{page.entries.map(entry => <tr key={entry.contest + "/" + entry.index}>
      <td>
        <a href={problemUrl(entry.contest, entry.index)} target="_blank" rel="noreferrer">
          <strong>{entry.contest}{entry.index}</strong> {entry.title}
        </a>
        <small>{entry.difficulty ?? "未定级"}{entry.tags.length > 0 &&
          " · " + entry.tags.map(tag => topicLabels[tag] ?? tag).join("、")}</small>
        <small className="mobile-time">{time.format(entry.at * 1000)} 北京时间</small>
      </td>
      <td>{entry.attempts} 次有效提交
        {entry.pending > 0 && <small>另有 {entry.pending} 次判定中</small>}
        <small>最近判定 · {verdictLabels[entry.verdict] ?? entry.verdict}</small></td>
      <td>{time.format(entry.at * 1000)}</td>
    </tr>)}</tbody>
  </table></div>;
  if (page.type === "reviews") return <div className="record-list">
    {page.entries.map(entry => <button className="record-button review-entry" key={entry.id + "/" + entry.position}
      onClick={() => onChoose(entry.id, entry.position)}>
      <span className="review-excerpt">
        <strong>{entry.code} · {entry.title}</strong>
        {entry.note && <small>想法　{entry.note}</small>}
        {entry.summary && <small>{entry.state === "question" ? "追问" : "分析"}　{entry.summary}</small>}
      </span>
      <span className="review-meta">
        <span className={`pill review-${entry.focusState === "pending" ? "question" : entry.state}`}>
          {entry.focusState === "pending" ? "旧版未安排"
            : entry.focusState === "confirmed" ? "已有补练方向"
            : entry.focusState === "dismissed" ? "不安排补练" : entry.state === "notes" ? "仅保存想法" : reviewStates[entry.state]}
        </span>
        <small>{time.format(entry.at * 1000)}</small>
      </span>
    </button>)}
  </div>;
  if (page.type === "sessions") return <div className="record-list">
    {page.entries.map(entry => <button className="record-button" key={entry.id} onClick={() => onChoose(entry.id)}>
      <span><strong>{time.format(entry.start * 1000)}</strong><small>目标难度 {entry.target}</small></span>
      <span className="record-codes">{entry.codes.join(" · ")}</span>
      <span className="pill">{entry.end === null ? "进行中" : "已结束"}</span>
    </button>)}
  </div>;
  if (page.type === "ratings") return <div className="table-scroll"><table>
    <thead><tr><th>比赛</th><th>排名</th><th>Rating</th><th>变化</th></tr></thead>
    <tbody>{page.entries.map(entry => {
      const change = entry.new - entry.old;
      return <tr key={entry.id}>
        <td><a href={`https://codeforces.com/contest/${entry.id}`} target="_blank" rel="noreferrer">{entry.name}</a>
          <small>{time.format(entry.at * 1000)}</small></td>
        <td>{entry.rank}</td><td>{entry.old} → {entry.new}</td>
        <td className={change > 0 ? "accepted" : change < 0 ? "negative" : ""}>{change > 0 ? "+" : ""}{change}</td>
      </tr>;
    })}</tbody>
  </table></div>;
  return <div className="table-scroll"><table className="submission-records">
    <thead><tr><th>题目</th><th>判定</th><th>提交时间（北京时间）</th></tr></thead>
    <tbody>{page.entries.map(entry => <tr key={entry.id}>
      <td>{entry.contest && entry.index ? <a href={problemUrl(entry.contest, entry.index)} target="_blank" rel="noreferrer">
        <strong>{entry.contest}{entry.index}</strong> {entry.title}</a> : (entry.title ?? entry.index ?? "未知题目")}
        <small>{entry.language} · #{entry.id} · {entry.hasSource ? "已保存源码" : "缺少源码"}</small>
        <small className="mobile-time">{time.format(entry.at * 1000)} 北京时间</small></td>
      <td className={entry.verdict === "OK" ? "accepted" : ""}>
        {entry.verdict ? verdictLabels[entry.verdict] ?? entry.verdict : "判定中"}</td>
      <td>{time.format(entry.at * 1000)}</td>
    </tr>)}</tbody>
  </table></div>;
}

export const Records = memo(function Records({ filter, onFilter, onChoose, revision }: {
  filter: RecordFilter; onFilter: (next: RecordFilter) => void; onChoose: ChooseRecord;
  revision: string;
}) {
  const { type, page, q, day, status, topic, sort, source } = filter;
  const query = q.trim();
  const url = "/api/records?" + new URLSearchParams({
    type, page: String(page), q: query,
    ...(type === "submissions" && source ? { source } : {}),
    ...(type === "backlog" ? { topic, sort, status } : { day, [type === "reviews" ? "status" : "verdict"]: status }),
  });
  const { data: current, error, retry } = useSnapshot<Page>(url, revision, query ? 250 : 0);
  useEffect(() => {
    if (current && !current.entries.length && filter.page > 1) {
      // A sync can remove the last matching row on a filtered page.
      onFilter({ ...filter, page: current.type === "backlog" ? current.lastPage ?? 1 : 1 });
    }
  }, [current, filter, onFilter]);

  function update(values: Partial<RecordFilter>) {
    onFilter({ ...filter, page: 1, ...values });
  }
  function changePage(next: number) {
    update({ page: next });
    window.scrollTo(0, 0);
  }
  const filtered = Boolean(query || day || status || topic || source);
  return <section className="panel records" aria-label="历史记录">
    <div className="tabs" role="group" aria-label="记录类型">
      {([["sessions", "练习"], ["reviews", "复盘"], ["ratings", "比赛"], ["submissions", "提交"], ["backlog", "待补"]] as const).map(([key, label]) =>
        <button key={key} aria-pressed={type === key} onClick={() => onFilter({ ...initialFilter, type: key })}>
          {label}
        </button>)}
    </div>
    <div className={type === "backlog" ? "record-filters backlog-filters" : "record-filters"}>
      <input type="search" aria-label={placeholders[type]} placeholder={placeholders[type]} value={q}
        maxLength={100} onChange={event => update({ q: event.target.value })}/>
      {type === "backlog" && <>
        <select aria-label="待补题目方向" value={topic} onChange={event => update({ topic: event.target.value })}>
          <option value="">全部方向</option>
          {Object.entries(topicLabels).map(([tag, label]) => <option key={tag} value={tag}>{label}</option>)}
        </select>
        <select aria-label="待补题目判定状态" value={status} onChange={event => update({ status: event.target.value })}>
          <option value="">全部判定状态</option>
          <option value="settled">无待判提交</option>
          <option value="pending">有待判提交</option>
        </select>
        <select aria-label="待补题目排序" value={sort} onChange={event => update({ sort: event.target.value })}>
          <option value="recent">最近尝试优先</option>
          <option value="attempts">尝试最多优先</option>
          <option value="difficulty">难度从低到高</option>
        </select>
      </>}
      {type === "submissions" && <>
        <input type="date" aria-label="提交日期（北京时间）" value={day} onChange={event => update({ day: event.target.value })}/>
        <select aria-label="判定结果" value={status} onChange={event => update({ status: event.target.value })}>
          <option value="">全部判定</option><option value="ac">AC</option><option value="failed">未通过</option>
          <option value="pending">判定中</option><option value="skipped">跳过</option>
        </select>
        <select aria-label="源码状态" value={source} onChange={event => update({ source: event.target.value })}>
          <option value="">全部源码状态</option><option value="cached">已保存源码</option><option value="missing">缺少源码</option>
        </select>
      </>}
      {type === "reviews" && <select aria-label="复盘状态" value={status} onChange={event => update({ status: event.target.value })}>
        <option value="">全部状态</option><option value="notes">仅保存想法</option>
        <option value="question">需要补充</option><option value="diagnosis">已有诊断</option>
        <option value="followup">已有补练方向</option>
        <option value="pending">排队或分析中</option><option value="unfinished">证据不足或未完成</option>
      </select>}
      {(filtered || sort !== initialFilter.sort) &&
        <button className="button small" onClick={() => onFilter({ ...initialFilter, type })}>重置</button>}
    </div>
    {current?.type === "backlog" && <p className="backlog-summary muted" role="status">
      共 {current.total} 道待补题 · 判定中和 SKIPPED 不计入有效提交。同步到 AC 后自动移出。
    </p>}
    {error && <p role="alert" className="notice">{error} <button className="button small"
      onClick={retry}>重试</button></p>}
    {!current && !error && <p className="muted empty" role="status">正在读取记录…</p>}
    {current && (current.entries.length ? <RecordList page={current} onChoose={onChoose}/> :
      <p className="muted empty">{type === "reviews" && status === "pending" && !q ? "目前没有正在处理的复盘。切换到「全部状态」可查看已完成的结果。" :
        filtered ? "没有符合条件的记录。" :
        type === "backlog" ? "已同步的记录中没有待补题。" : "暂无记录。"}</p>)}
    {(page > 1 || current?.more) && <nav className="record-pages" aria-label="历史记录分页">
      <button className="button small" disabled={page === 1} onClick={() => changePage(page - 1)}>上一页</button>
      <span aria-live="polite">第 {page} 页{current?.type === "backlog" && current.lastPage ? ` / 共 ${current.lastPage} 页` : ""}</span>
      <button className="button small" disabled={!current?.more} onClick={() => changePage(page + 1)}>下一页</button>
    </nav>}
  </section>;
});
