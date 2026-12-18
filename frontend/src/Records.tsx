import { useEffect, useState } from "react";
import { call, problemUrl } from "./api";
import { reviewStates } from "./Review";

type Practice = { id: string; start: number; end: number | null; target: number; codes: string[] };
type Rating = { id: number; name: string; rank: number; old: number; new: number; at: number };
type ReviewEntry = {
  id: string; position: number; code: string; title: string; at: number;
  state: keyof typeof reviewStates | "notes"; note: string; summary: string | null;
};
type Submission = {
  id: string; contest: number | null; index: string | null; title: string | null;
  language: string; verdict: string | null; at: number;
};
type Page = { more: boolean } & (
  { type: "sessions"; entries: Practice[] } |
  { type: "reviews"; entries: ReviewEntry[] } |
  { type: "ratings"; entries: Rating[] } |
  { type: "submissions"; entries: Submission[] }
);
export type RecordFilter = { type: Page["type"]; page: number; q: string; day: string; status: string };
export const initialFilter: RecordFilter = { type: "sessions", page: 1, q: "", day: "", status: "" };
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
};

function RecordList({ page, onChoose }: { page: Page; onChoose: ChooseRecord }) {
  if (page.type === "reviews") return <div className="record-list">
    {page.entries.map(entry => <button className="record-button review-entry" key={entry.id + "/" + entry.position}
      onClick={() => onChoose(entry.id, entry.position)}>
      <span className="review-excerpt">
        <strong>{entry.code} · {entry.title}</strong>
        {entry.note && <small>想法　{entry.note}</small>}
        {entry.summary && <small>{entry.state === "question" ? "追问" : "分析"}　{entry.summary}</small>}
      </span>
      <span className="review-meta">
        <span className={`pill review-${entry.state}`}>{entry.state === "notes" ? "仅保存想法" : reviewStates[entry.state]}</span>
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
        <small>{entry.language} · #{entry.id}</small>
        <small className="mobile-time">{time.format(entry.at * 1000)} 北京时间</small></td>
      <td className={entry.verdict === "OK" ? "accepted" : ""}>
        {entry.verdict ? verdictLabels[entry.verdict] ?? entry.verdict : "判定中"}</td>
      <td>{time.format(entry.at * 1000)}</td>
    </tr>)}</tbody>
  </table></div>;
}

export function Records({ filter, onFilter, onChoose, revision }: {
  filter: RecordFilter; onFilter: (next: RecordFilter) => void; onChoose: ChooseRecord;
  revision: string;
}) {
  const [result, setResult] = useState<{ url: string; page: Page } | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const { type, page, q, day, status } = filter;
  const url = "/api/records?" + new URLSearchParams({
    type, page: String(page), q: q.trim(), day, [type === "reviews" ? "status" : "verdict"]: status,
  });
  const current = result?.url === url ? result.page : null;
  useEffect(() => {
    let active = true;
    setError("");
    async function read() {
      try {
        const response = await call<Page>(url);
        if (!active) return;
        setResult({ url, page: response });
        if (response.type === "reviews" && response.entries.some(entry =>
          entry.state === "queued" || entry.state === "running")) {
          timer = window.setTimeout(read, 3000);
        }
      } catch (failure) {
        if (active) setError((failure as Error).message);
      }
    }
    let timer = window.setTimeout(read, q.trim() ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [url, revision, retry]);

  function update(values: Partial<RecordFilter>) {
    onFilter({ ...filter, page: 1, ...values });
  }
  const filtered = Boolean(q || day || status);
  return <section className="panel records" aria-label="历史记录">
    <div className="tabs" role="group" aria-label="记录类型">
      {([["sessions", "练习"], ["reviews", "复盘"], ["ratings", "比赛"], ["submissions", "提交"]] as const).map(([key, label]) =>
        <button key={key} aria-pressed={type === key} onClick={() => onFilter({ ...initialFilter, type: key })}>
          {label}
        </button>)}
    </div>
    <div className="record-filters">
      <input type="search" aria-label={placeholders[type]} placeholder={placeholders[type]} value={q}
        maxLength={100} onChange={event => update({ q: event.target.value })}/>
      {type === "submissions" && <>
        <input type="date" aria-label="提交日期（北京时间）" value={day} onChange={event => update({ day: event.target.value })}/>
        <select aria-label="判定结果" value={status} onChange={event => update({ status: event.target.value })}>
          <option value="">全部判定</option><option value="ac">AC</option><option value="failed">未通过</option>
          <option value="pending">判定中</option><option value="skipped">跳过</option>
        </select>
      </>}
      {type === "reviews" && <select aria-label="复盘状态" value={status} onChange={event => update({ status: event.target.value })}>
        <option value="">全部状态</option><option value="notes">仅保存想法</option>
        <option value="question">需要补充</option><option value="diagnosis">已有诊断</option>
        <option value="pending">排队或分析中</option><option value="unfinished">证据不足或未完成</option>
      </select>}
      {filtered && <button className="button small" onClick={() => onFilter({ ...initialFilter, type })}>重置</button>}
    </div>
    {error && <p role="alert" className="notice">{error} <button className="button small"
      onClick={() => setRetry(n => n + 1)}>重试</button></p>}
    {!current && !error && <p className="muted empty" role="status">正在读取记录…</p>}
    {current && (current.entries.length ? <RecordList page={current} onChoose={onChoose}/> :
      <p className="muted empty">{filtered ? "没有符合条件的记录。" : "暂无记录。"}</p>)}
    {(page > 1 || current?.more) && <nav className="record-pages" aria-label="历史记录分页">
      <button className="button small" disabled={page === 1} onClick={() => update({ page: page - 1 })}>上一页</button>
      <span>第 {page} 页</span>
      <button className="button small" disabled={!current?.more} onClick={() => update({ page: page + 1 })}>下一页</button>
    </nav>}
  </section>;
}
