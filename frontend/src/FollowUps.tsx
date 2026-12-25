import { useEffect, useRef, useState } from "react";
import { problemUrl } from "./api";
import { focusLabel, type ReviewLocation } from "./diagnosis";
import { filters, states, followUpPage, reassignmentNote, type FollowUp, type FollowUpLocation, type FollowUpNavigation } from "./followUpData";

export function FollowUps({ items, restore, onOpenFollowUp, onOpenTraining }: FollowUpNavigation & { items: FollowUp[] }) {
  const panel = useRef<HTMLElement>(null);
  const [location, setLocation] = useState<FollowUpLocation>(restore ?? { filter: "all", page: 1 });
  useEffect(() => {
    if (!restore) return;
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "start" });
  }, [restore]);

  const { groups, filter, page, pages, rows } = followUpPage(items, location);
  const open = ({ id, position }: ReviewLocation) => onOpenFollowUp(id, position, { filter, page });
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
    <small>近 90 天按北京时间统计，同题只看最近一次补练。有效提交计至首次 AC 或下次布置，结束后通过不改变组内成绩。</small>
    {filter === "judging" && <small>已通过的题也可能有更早的提交待判。判定更新后才能确认是否一次通过。</small>}
    {rows.length ? <ul>{rows.map(item => {
      const { origin, topic, run } = item;
      const focus = focusLabel(topic, item.skill);
      return <li key={item.id + "/" + item.position}>
        <div className="follow-up-problem">
          <a href={problemUrl(item.contest, item.index)} target="_blank" rel="noreferrer">
            <strong>{item.contest}{item.index}</strong> {item.title}
          </a>
          <small>{item.day} 布置 · {item.difficulty} · {item.retry ? "换题巩固" : item.reinforcement ? "近期巩固" : "复盘补练"}{focus && " · " + focus}</small>
          {item.reassignedDay && <small>{reassignmentNote(item.reassignedDay)}</small>}
        </div>
        <div className="follow-up-result">
          <span className={"pill " + (item.solvedDay ? "ac" : item.state === "blocked" ? "needs-work" : "")}>
            {states[item.state]}
          </span>
          <small>有效提交 {item.attempts} 次{item.pending ? ` · ${item.pending} 次待判` : ""}
            {item.solvedDay && " · " + item.solvedDay + " 通过"}</small>
        </div>
        <div className="action-inline">
          {run && <button className="button small" onClick={() => onOpenTraining(run, { filter, page })}>训练成效</button>}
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
