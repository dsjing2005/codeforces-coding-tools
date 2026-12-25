import { memo, useState } from "react";
import { useSnapshot } from "./api";
import { FollowUps } from "./FollowUps";
import type { FollowUp, FollowUpNavigation } from "./followUpData";
import { Radar, SkillReport, SkillTable } from "./SkillReport";
import type { BacklogNavigation } from "./SkillProfile";
import { percent, duration, firstSamples, summarize, trendIndex, type ActivityDay, type Counts,
  type Summary, type Skill, type UnsolvedProblem } from "./analyticsData";
import "./analytics.css";

type Report = Summary & {
  rating: number | null;
  skills: Skill[];
  ratings: { day: string; name: string; value: number }[];
  weeks: { start: string; total: number; rate: number | null; seconds: number | null }[];
  days: ActivityDay[];
  earlierDays: ActivityDay[];
  practiceLinks: Record<string, UnsolvedProblem[]>;
  followUps: FollowUp[];
  bands: (Counts & { low: number | null })[];
};
const modes = ["Rating", "每周刷题", "平均耗时", "一次 AC 率"];
function Trends({ data }: { data: Report }) {
  const [mode,setMode] = useState(data.ratings.length ? 0 : 1);
  const [index,setIndex] = useState<number | null>(null);
  const series = mode === 0 ? data.ratings.map(r => ({ label: r.day, value: r.value, detail: r.name })) :
    data.weeks.map(w => ({ label: w.start, detail: "起的一周", value: mode === 1 ? w.total :
      mode === 2 ? (w.seconds === null ? null : +(w.seconds/60).toFixed(2)) : w.rate }));
  const values = series.flatMap(p => p.value === null ? [] : [p.value]);
  const min = mode === 0 && values.length ? Math.floor((Math.min(...values)-1)/100)*100 : 0;
  const max = mode === 3 ? 100 : mode === 0 ? Math.ceil((Math.max(0,...values)+1)/100)*100 :
    Math.max(4,Math.ceil(Math.max(0,...values)/4)*4);
  const x = (i:number) => series.length === 1 ? 265 : 62 + 414*i/(series.length-1);
  const y = (v:number) => 197-168*(v-min)/(max-min);
  const unit = [""," 题"," 分钟","%"][mode];
  const active = trendIndex(series, index);
  const current = series[active];
  const path = series.map(({value},i) => value === null ? "" :
    (series[i-1]?.value == null ? "M" : "L") + x(i) + "," + y(value)).join(" ");
  return <section className="panel trend">
    <div className="section-heading"><h2>个人成长趋势</h2><small>{mode ? "近 12 周 · 周一起" : "全部定级比赛"}</small></div>
    <div className="trend-tabs">{modes.map((label,i) =>
      <button key={label} aria-pressed={mode === i} onClick={() => {setMode(i);setIndex(null);}}>{label}</button>)}</div>
    {values.length ? <>
      <svg viewBox="0 0 520 232" role="img" aria-label={modes[mode]+"变化趋势"}>
        {Array.from({length:5},(_,i) => min + (max-min)*i/4).map(v => <g key={v}>
          <line x1="46" x2="500" y1={y(v)} y2={y(v)} stroke="#dee6ef" strokeDasharray="4 4" />
          <text x="40" y={y(v)+5} textAnchor="end">{v}{mode===3?"%":""}</text></g>)}
        {mode !== 1 && <path d={path} fill="none" stroke="#227a74" strokeWidth="3" strokeLinejoin="round" />}
        {series.map(({label,value},i) => <g key={i}>
          {value !== null && (mode === 1 ?
            <rect x={x(i)-11} width="22" y={y(value)} height={197-y(value)} rx="4" fill={active===i?"#ba3b1d":"#28877c"}/> :
            <circle cx={x(i)} cy={y(value)} r={active===i?5:series.length>60?1.6:3.5} fill={active===i?"#ba3b1d":"#227a74"} />)}
          {(i===0 || i===series.length-1 || (series.length>=6 && i===Math.floor(series.length/2))) &&
            <text x={x(i)} y="222" textAnchor="middle">{mode ? label.slice(5) : label}</text>}
        </g>)}
        <rect width="520" height="232" fill="transparent" onPointerMove={e => {
          const box=e.currentTarget.getBoundingClientRect();
          setIndex(Math.max(0,Math.round(((e.clientX-box.left)*520/box.width-62)/414*(series.length-1))));
        }} />
      </svg>
      <input aria-label="选择趋势日期" type="range" min={0} max={series.length-1} value={active}
        aria-valuetext={current.label + " " + (current.value === null ? "暂无样本" : current.value+unit)}
        onChange={e => setIndex(+e.target.value)} />
      <p className="trend-value"><strong>{current.value === null ? "暂无样本" : current.value+unit}</strong>
        {current.label} {current.detail}</p>
    </> : <p className="muted no-series">{mode ? "近 12 周没有对应样本" : "暂无 Rating 变化记录"}</p>}
  </section>;
}

function Comparison({ label, value, previous, unit }: {
  label: string; value: number | null; previous: number | null; unit: string;
}) {
  const delta = value === null || previous === null ? null : +(value - previous).toFixed(1);
  const change = delta === null ? "暂无对比" : delta === 0 ? "持平" :
    (delta > 0 ? "+" : "") + delta + (unit === "%" ? " 个百分点" : " " + unit);
  return <div>
    <small>{label}</small>
    <strong>{value === null ? "—" : unit === "%" ? value.toFixed(1) + "%" : value + " " + unit}</strong>
    <small className={delta !== null && delta > 0 ? "gain" : ""}>{change}</small>
  </div>;
}

type ReportProps = { data: Report; onViewDay: (day: string) => void };

function Activity({ data, onViewDay }: ReportProps) {
  const [period, setPeriod] = useState(30);
  const [selected, select] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const history = [...data.earlierDays, ...data.days];
  const days = history.slice(-period);
  const previousDays = history.slice(-2 * period, -period);
  const current = summarize(days);
  const previous = summarize(previousDays);
  const focus = days.find(day => day.day === (hovered ?? selected)) ?? days[days.length - 1];
  const dates = (range: ActivityDay[]) => range[0].day.slice(5) + " 至 " + range[range.length - 1].day.slice(5);
  return <section className="panel activity">
    <div className="section-heading">
      <h2>近期训练</h2>
      <div className="trend-tabs" role="group" aria-label="训练统计时段">
        {[7, 30, 90].map(n => <button key={n} aria-pressed={period === n}
          onClick={() => { setPeriod(n); select(null); setHovered(null); }}>近 {n} 天</button>)}
      </div>
    </div>
    <small>{dates(days)} · 对比 {dates(previousDays)}</small>
    <div className="comparisons" aria-live="polite">
      <Comparison label="活跃天数" value={current.active} previous={previous.active} unit="天" />
      <Comparison label="新尝试" value={current.started} previous={previous.started} unit="题" />
      <Comparison label="首次通过" value={current.solved} previous={previous.solved} unit="题" />
      <Comparison label="一次 AC 率" value={current.rate} previous={previous.rate} unit="%" />
    </div>
    <div className="section-heading heat-heading">
      <strong>每日尝试题数</strong>
      <small>少 <span className="heat-key" aria-hidden="true">
        {[0, 1, 2, 3, 4].map(n => <i key={n} data-count={n}/>)}
      </span> 4+ 题</small>
    </div>
    <div className="heat-grid" data-period={period} role="group" aria-label="每日尝试题数，使用左右方向键切换日期"
      onPointerLeave={() => setHovered(null)}>
      {days.map(({day, total, solved}, index) =>
      <button key={day} aria-pressed={day === focus.day}
        tabIndex={day === focus.day ? 0 : -1}
        aria-label={day + "，尝试 " + total + " 题，首次通过 " + solved + " 题"}
        data-count={Math.min(total, 4)} data-month={day.endsWith("-01") || undefined}
        onFocus={() => { setHovered(null); select(day); }}
        onKeyDown={event => {
          const positions: Record<string, number> = {
            ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: days.length - 1,
          };
          const next = positions[event.key];
          if (next === undefined) return;
          event.preventDefault();
          const sibling = event.currentTarget.parentElement?.children[next];
          if (sibling instanceof HTMLButtonElement) sibling.focus();
        }}
        onPointerEnter={() => setHovered(day)} onClick={() => select(day)}>
        {day.endsWith("-01") ? Number(day.slice(5, 7)) + "月" : Number(day.slice(-2))}
      </button>)}
    </div>
    <div className="day-detail">
      <small>{focus.day} · 尝试 {focus.total} 题 · 首次通过 {focus.solved} 题</small>
      <button className="button small" onClick={() => onViewDay(focus.day)}>查看当天提交</button>
    </div>
  </section>;
}

function Difficulty({ data }: { data: Report }) {
  return (
    <section className="panel">
      <div className="section-heading"><h2>不同难度通过率</h2><small>AC / 尝试</small></div>
      <div className="bands">{data.bands.map(({low,total,solved}) =>
        <div key={low ?? "unknown"}><span>{low === null ? "未定级" : low+"–"+(low+199)}</span>
          <div><div style={{width:percent(solved,total)}} /></div>
          <strong>{percent(solved,total)}</strong><small>{solved}/{total}</small></div>)}</div>
      {!data.bands.length && <p className="muted">暂无已判定记录</p>}
    </section>
  );
}

function Profile({ data, onViewDay, onViewBacklog, ...navigation }: ReportProps & FollowUpNavigation & BacklogNavigation) {
  const unknown = data.total - firstSamples(data);
  const metrics = [
    ["总刷题数",data.total,"按题目去重"],["AC 题数",data.solved,"通过率 "+percent(data.solved,data.total)],
    ["一次 AC 率",percent(data.first,firstSamples(data)),data.first+" 题一次通过"+(unknown ? " · "+unknown+" 题首交待判" : "")],
    ["平均解题时间",duration(data.seconds),data.timed+" 题有有效计时"],
    ["当前 Rating",data.rating ?? "未定级",data.ratings.length+" 场评分记录"],
  ];
  return <div className="analytics">
    <section className="panel metrics" aria-label="个人训练数据概览">
      {metrics.map(([label,value,hint]) => <div key={label}><span>{label}</span><strong>{value}</strong><small>{hint}</small></div>)}
    </section>
    {!data.total && <p className="muted">暂无可统计的已判定题目。同步提交记录后可查看能力画像。</p>}
    <SkillReport skills={data.skills} links={data.practiceLinks} onViewBacklog={onViewBacklog}/>
    <div className="analysis-grid">
      <Activity data={data} onViewDay={onViewDay}/>
      <Trends data={data}/>
      <Radar skills={data.skills}/>
      <Difficulty data={data}/>
    </div>
    {data.followUps.length > 0 && <FollowUps items={data.followUps} {...navigation}/>}
    <SkillTable skills={data.skills}/>
  </div>;
}

export const Analytics = memo(function Analytics({ syncing, ready, revision, ...navigation }: FollowUpNavigation & BacklogNavigation & {
  syncing: boolean; ready: boolean; revision: string; onViewDay: (day: string) => void;
}) {
  const { data, error, retry } = useSnapshot<Report>("/api/analytics", revision);
  if (data && (!data.earlierDays || !data.practiceLinks || !data.followUps)) {
    return <p className="notice" role="alert">学习分析视图需要更新，请停止工作台后用 Start.cmd -Rebuild 重新启动。</p>;
  }
  return <>
    {(!ready || syncing) && <p className="notice">同步尚未完成，当前统计可能不完整。</p>}
    {error && <p className="notice" role="alert">{error} <button className="button small" onClick={retry}>重试</button></p>}
    {data ? <Profile data={data} {...navigation}/> : !error && <p role="status">正在汇总练习记录…</p>}
  </>;
});
