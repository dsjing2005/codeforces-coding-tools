import { useEffect, useRef, useState } from "react";
import { problemUrl } from "./api";
import { topicLabels } from "./topics";

const states = {
  assigned: "暂无有效提交", attempted: "已尝试", blocked: "多次未通过",
  skipped: "已跳过", accepted: "组内通过", late: "结束后通过", judging: "等待判题",
};
const filters = { all: "全部", pending: "待完成", accepted: states.accepted, late: states.late };
const pageSize = 5;
type Target = { id: string; position: number };
export type FollowUp = Target & {
  contest: number; index: string; title: string; difficulty: number;
  topic: string | null; skill: string | null; reinforcement: boolean; retry: boolean;
  attempts: number; pending?: number; day: string; solvedDay: string | null;
  state: keyof typeof states; origin: Target | null;
};
export type FollowUpLocation = { filter: keyof typeof filters; page: number };
export type FollowUpNavigation = {
  restore: FollowUpLocation | null;
  onOpenFollowUp: (id: string, position: number, location: FollowUpLocation) => void;
};

export function FollowUps({ items, restore, onOpenFollowUp }: FollowUpNavigation & { items: FollowUp[] }) {
  const panel = useRef<HTMLElement>(null);
  const [location, setLocation] = useState<FollowUpLocation>(restore ?? { filter: "all", page: 1 });
  useEffect(() => {
    if (!restore) return;
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "start" });
  }, [restore]);

  const groups = {
    all: items, pending: items.filter(item => !item.solvedDay),
    accepted: items.filter(item => item.state === "accepted"), late: items.filter(item => item.state === "late"),
  };
  const { filter } = location;
  const filtered = groups[filter];
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(location.page, pages);
  const open = ({ id, position }: Target) => onOpenFollowUp(id, position, { filter, page });
  return <section className="panel follow-ups" aria-label="补练追踪" tabIndex={-1} ref={panel}>
    <div className="section-heading">
      <h2>补练追踪</h2>
      <div className="trend-tabs" role="group" aria-label="补练状态">
        {(Object.keys(filters) as (keyof typeof filters)[]).map(key =>
          <button key={key} aria-pressed={key === filter} onClick={() => setLocation({ filter: key, page: 1 })}>
            {filters[key]} {groups[key].length}
          </button>)}
      </div>
    </div>
    <small>近 90 天按北京时间统计，同题只看最近一次布置。有效提交计至首次 AC，结束后通过不改变组内成绩。</small>
    {filtered.length ? <ul>{filtered.slice((page - 1) * pageSize, page * pageSize).map(item => {
      const { origin, topic } = item;
      const focus = item.skill ?? (topic && (topicLabels[topic] ?? topic));
      return <li key={item.id + "/" + item.position}>
        <div className="follow-up-problem">
          <a href={problemUrl(item.contest, item.index)} target="_blank" rel="noreferrer">
            <strong>{item.contest}{item.index}</strong> {item.title}
          </a>
          <small>{item.day} 布置 · {item.difficulty} · {item.retry ? "换题巩固" : item.reinforcement ? "近期巩固" : "复盘补练"}{focus && " · " + focus}</small>
        </div>
        <div className="follow-up-result">
          <span className={"pill " + (item.solvedDay ? "ac" : item.state === "blocked" ? "needs-work" : "")}>
            {states[item.state]}
          </span>
          <small>有效提交 {item.attempts} 次{item.pending ? ` · ${item.pending} 次待判` : ""}
            {item.solvedDay && " · " + item.solvedDay + " 通过"}</small>
        </div>
        <div className="action-inline">
          {origin && <button className="button small" onClick={() => open(origin)}>{item.retry ? "上次补练" : "原题复盘"}</button>}
          <button className="button small" onClick={() => open(item)}>本题复盘</button>
        </div>
      </li>;
    })}</ul> : <p className="muted" role="status">暂无「{filters[filter]}」的补练题。</p>}
    {pages > 1 && <div className="action-inline follow-up-pages">
      <button className="button small" disabled={page === 1} onClick={() => setLocation({ filter, page: page - 1 })}>上一页</button>
      <small aria-live="polite">第 {page} / {pages} 页</small>
      <button className="button small" disabled={page === pages} onClick={() => setLocation({ filter, page: page + 1 })}>下一页</button>
    </div>}
  </section>;
}
