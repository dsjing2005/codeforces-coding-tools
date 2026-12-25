import { useCallback, useEffect, useRef, useState } from "react";
import { call, usePolling } from "./api";

type Phase = "BEFORE" | "CODING" | "PENDING_SYSTEM_TEST" | "SYSTEM_TEST" | "FINISHED";
type Contest = {
  id: number;
  name: string;
  phase: Phase;
  startsAt: number | null;
  duration: number | null;
};
type Schedule = { entries: Contest[]; refreshing: boolean; updatedAt: number | null; error: string };
type Tab = "upcoming" | "current" | "recent";

const tabs: { id: Tab; label: string; empty: string }[] = [
  { id: "upcoming", label: "即将开始", empty: "Codeforces 暂未公布即将开始的比赛。" },
  { id: "current", label: "进行中", empty: "目前没有进行中的比赛。" },
  { id: "recent", label: "近期结束", empty: "暂无近期结束的比赛。" },
];
const phases: Record<Phase, string> = {
  BEFORE: "未开始", CODING: "比赛中", PENDING_SYSTEM_TEST: "等待系统测试",
  SYSTEM_TEST: "系统测试中", FINISHED: "已结束",
};
const dateTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function group(phase: Phase): Tab {
  if (phase === "BEFORE") return "upcoming";
  if (phase === "FINISHED") return "recent";
  return "current";
}

function durationText(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (!hours) return `${minutes} 分钟`;
  return remainder ? `${hours} 小时 ${remainder} 分钟` : `${hours} 小时`;
}

function countdown(contest: Contest, now: number) {
  if (contest.startsAt === null) return null;
  if (contest.phase === "BEFORE") {
    const untilStart = contest.startsAt - now;
    if (untilStart <= 0) return "已到开赛时间，等待赛程更新";
    if (untilStart < 60) return "即将开赛";
    const days = Math.floor(untilStart / 86400);
    return days ? `距开赛 ${days} 天 ${Math.floor(untilStart % 86400 / 3600)} 小时`
      : "距开赛 " + durationText(untilStart);
  }
  if (contest.phase !== "CODING" || contest.duration === null) return null;
  const remaining = contest.startsAt + contest.duration - now;
  if (remaining <= 0) return "已到结束时间，等待赛程更新";
  return remaining < 60 ? "剩余不足 1 分钟" : "剩余 " + durationText(remaining);
}

function ContestRow({ contest, now }: { contest: Contest; now: number }) {
  const remaining = countdown(contest, now);
  const page = contest.phase === "BEFORE" ? "contests" : "contest";
  const url = `https://codeforces.com/${page}/${contest.id}`;
  const register = `https://codeforces.com/contestRegistration/${contest.id}`;
  const canOpenRegistration = contest.phase === "BEFORE" || contest.phase === "CODING";
  return <li className="contest-row">
    <div className="contest-details">
      <div className="contest-phase">
        <span className={`pill contest-${group(contest.phase)}`}>{phases[contest.phase]}</span>
        {remaining && <span>{remaining}</span>}
      </div>
      <h2><a href={url} target="_blank" rel="noreferrer">{contest.name}</a></h2>
      <div className="contest-meta">
        {contest.startsAt === null ? <span>开赛时间待定</span> :
          <time dateTime={new Date(contest.startsAt * 1000).toISOString()}>{dateTime.format(contest.startsAt * 1000)}</time>}
        {contest.duration !== null && <span>时长 {durationText(contest.duration)}</span>}
      </div>
    </div>
    <div className="contest-actions">
      {canOpenRegistration && <a className="button primary" href={register} target="_blank" rel="noreferrer"
        aria-label={`去报名 ${contest.name}`}>去报名</a>}
      <a className="button" href={url} target="_blank" rel="noreferrer"
        aria-label={`打开比赛 ${contest.name}`}>打开比赛</a>
    </div>
  </li>;
}

export function Contests() {
  const [tab, setTab] = useState<Tab>("upcoming");
  const [query, setQuery] = useState("");
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [error, setError] = useState("");
  const [requesting, setRequesting] = useState(false);
  const revision = useRef(0);

  const read = useCallback(async (refresh = false) => {
    const request = ++revision.current;
    if (refresh) setRequesting(true);
    try {
      const result = await call<Schedule>("/api/contests", refresh ? {} : undefined);
      if (request === revision.current) {
        setSchedule(result);
        setError("");
      }
      return result.refreshing ? 3000 : 15000;
    } catch {
      if (request === revision.current) setError("无法读取比赛列表，请重试。");
    } finally {
      if (refresh) setRequesting(false);
    }
  }, []);

  usePolling(read, 15000, !requesting);
  useEffect(() => () => { ++revision.current; }, []);

  const now = Math.floor(Date.now() / 1000);
  const search = query.trim().toLowerCase();
  const entries = schedule?.entries.filter(entry => group(entry.phase) === tab &&
    `${entry.id} ${entry.name}`.toLowerCase().includes(search)) ?? [];
  const refreshing = requesting || schedule?.refreshing;
  const warning = error || schedule?.error;
  return <section className="panel contest-list" aria-label="Codeforces 比赛列表">
    <div className="contest-toolbar">
      <div>
        <p className="contest-source">Codeforces 公开赛程<span> · 北京时间</span></p>
        {schedule?.updatedAt && <p className="muted contest-update">上次更新 {dateTime.format(schedule.updatedAt * 1000)}</p>}
      </div>
      <button className="button" disabled={refreshing} onClick={() => void read(true)}>
        {refreshing ? "刷新中…" : "刷新赛程"}</button>
    </div>
    <div className="tabs contest-tabs" aria-label="比赛状态">
      {tabs.map(({ id, label }) => <button key={id} onClick={() => setTab(id)} aria-pressed={id === tab}>{label}</button>)}
      <input type="search" aria-label="搜索赛程" placeholder="比赛名称或编号" value={query}
        onChange={event => setQuery(event.target.value)}/>
    </div>
    {warning && <p className="notice contest-error" role="status">{warning}{schedule?.updatedAt ? "，当前显示上次更新的赛程。" : ""}</p>}
    {entries.length > 0 ? <ul className="contest-rows">
      {entries.map((contest) => <ContestRow key={contest.id} contest={contest} now={now} />)}
    </ul> : (!schedule || (!schedule.updatedAt && refreshing)) && !warning ?
      <p className="muted contest-empty" role="status">正在读取 Codeforces 赛程…</p> :
      schedule?.updatedAt ? <p className="muted contest-empty">
        {search ? "当前分类中没有匹配的比赛。" : tabs.find((entry) => entry.id === tab)?.empty}
      </p> : null}
  </section>;
}
