import { memo, useState } from "react";
import { problemUrl, useSnapshot } from "./api";
import { FollowUps, type FollowUp, type FollowUpNavigation } from "./FollowUps";
import "./analytics.css";

type Counts = { total: number; solved: number };
type Summary = Counts & { first: number; timed: number; seconds: number | null };
type Skill = Summary & { tag: string; difficulty: number | null; score: number };
type ActivityDay = Counts & { day: string; started: number; first: number };
type UnsolvedProblem = {
  contest: number; index: string; title: string; difficulty: number | null; attempts: number; day: string;
};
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
const topics: Record<string, string> = {
  dp: "动态规划", greedy: "贪心", graphs: "图论", math: "数学", "data structures": "数据结构",
  "binary search": "二分", strings: "字符串", "constructive algorithms": "构造", "two pointers": "双指针",
};
const percent = (n: number, total: number) => total ? (100*n/total).toFixed(1) + "%" : "—";
const duration = (seconds: number | null) => seconds === null ? "—" :
  seconds < 60 ? seconds + " 秒" : +(seconds/60).toFixed(1) + " 分钟";
function level(s: Skill) {
  if (s.total < 5) return "样本不足";
  return s.score >= 80 ? "熟练" : s.score >= 70 ? "良好" : s.score >= 60 ? "待提升" :
    s.score >= 45 ? "薄弱" : "重点加强";
}

function Radar({ skills }: { skills: Skill[] }) {
  const axes = Object.keys(topics).map(tag => skills.find(s => s.tag === tag)!);
  function point(i: number, radius: number) {
    const a = 2*Math.PI*i/axes.length;
    return [200 + radius*Math.sin(a), 162 - radius*Math.cos(a)];
  }
  const polygon = (values: number[]) => values.map((v,i) => point(i,v).join(",")).join(" ");
  return <section className="panel">
    <div className="section-heading"><h2>算法能力雷达</h2><small>综合分 · 尝试题数</small></div>
    <svg className="radar" viewBox="0 0 400 320" role="img" aria-label="九个方向的能力评分和题数，详细数据见薄弱知识点分析">
      {[110,88,66,44,22].map(r => <polygon key={r} points={polygon(axes.map(() => r))}
        fill="#f6f9fd" stroke="#d4deeb" />)}
      {axes.map((s,i) => {
        const [x,y] = point(i,110), [tx,ty] = point(i,140);
        return <g key={s.tag}>
          <line x1="200" y1="162" x2={x} y2={y} stroke="#d4deeb" />
          <text x={tx} y={ty-3} textAnchor="middle" fontSize="13" fontWeight="600" fill="#243858">
            {topics[s.tag]}<tspan x={tx} dy="16" fontSize="12" fill="#58677d">{s.total ? s.score : "—"} · {s.total} 题</tspan>
          </text>
        </g>;
      })}
      <polygon points={polygon(axes.map(s => s.score*1.1))} fill="#277fbd30" stroke="#226aaa" strokeWidth="2" />
      {axes.map((s,i) => {
        const [cx,cy] = point(i,s.score*1.1);
        return s.total > 0 && <circle key={s.tag} cx={cx} cy={cy} r="4" fill={s.total<5 ? "#fff" : "#226aaa"} stroke="#226aaa">
          <title>{topics[s.tag]} · {s.score} 分 · {level(s)}</title></circle>;
      })}
    </svg>
    <small>空心点表示不足 5 题，仅供参考。无样本方向不评分。</small>
  </section>;
}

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
  const active = Math.min(index ?? series.length-1,series.length-1);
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
        onChange={e => setIndex(+e.target.value)} />
      <p className="trend-value"><strong>{current.value === null ? "暂无样本" : current.value+unit}</strong>
        {current.label} {current.detail}</p>
    </> : <p className="muted no-series">{mode ? "近 12 周没有对应样本" : "暂无 Rating 变化记录"}</p>}
  </section>;
}

function summarize(days: ActivityDay[]) {
  const totals = { active: 0, started: 0, solved: 0, first: 0 };
  for (const day of days) {
    if (day.total) totals.active++;
    totals.started += day.started;
    totals.solved += day.solved;
    totals.first += day.first;
  }
  return {
    ...totals,
    rate: totals.started ? 100 * totals.first / totals.started : null,
  };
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
  const focus = days.find(day => day.day === (selected ?? hovered)) ?? days[days.length - 1];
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
    <div className="heat-grid" data-period={period} role="group" aria-label="每日尝试题数，使用左右方向键切换日期">
      {days.map(({day, total, solved}, index) =>
      <button key={day} aria-pressed={day === focus.day}
        tabIndex={day === focus.day ? 0 : -1}
        aria-label={day + "，尝试 " + total + " 题，首次通过 " + solved + " 题"}
        data-count={Math.min(total, 4)} data-month={day.endsWith("-01") || undefined}
        onFocus={() => select(day)}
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

type BacklogNavigation = { onViewBacklog: (topic: string) => void };

function PracticeSuggestions({ skills, links, onViewBacklog }: BacklogNavigation & {
  skills: Skill[]; links: Report["practiceLinks"];
}) {
  const [chosen, setChosen] = useState("");
  const candidates = skills.filter(skill => links[skill.tag]?.length);
  const skill = candidates.find(item => item.tag === chosen) ?? candidates[0];
  if (!skill) return null;
  const pending = skill.total - skill.solved;
  return <div className="practice-suggestions">
    <div className="section-heading">
      <h3>待补题目</h3>
      <select aria-label="待补题目算法方向" value={skill.tag} onChange={event => setChosen(event.target.value)}>
        {candidates.map(item => <option key={item.tag} value={item.tag}>
          {topics[item.tag]}（{item.total - item.solved} 题）
        </option>)}
      </select>
    </div>
    <ul>{links[skill.tag].map(problem =>
      <li key={problem.contest + "/" + problem.index}>
        <a href={problemUrl(problem.contest, problem.index)} target="_blank" rel="noreferrer">
          <strong>{problem.contest}{problem.index}</strong> {problem.title}
        </a>
        <small>{problem.difficulty ?? "未定级"} · 已尝试 {problem.attempts} 次 · {problem.day}</small>
      </li>)}</ul>
    <button className="button small" onClick={() => onViewBacklog(skill.tag)}>
      查看{topics[skill.tag]}全部待补题（{pending}）
    </button>
  </div>;
}

function Profile({ data, onViewDay, onViewBacklog, ...navigation }: ReportProps & FollowUpNavigation & BacklogNavigation) {
  const skills = Object.keys(topics).map(tag => data.skills.find(s => s.tag === tag) ??
    {tag,total:0,solved:0,first:0,timed:0,seconds:null,difficulty:null,score:0});
  const ordered = [...skills].sort((a,b) => Number(a.total<5)-Number(b.total<5) ||
    (a.total<5 ? b.total-a.total : a.score-b.score));
  const weak = ordered.filter(s => s.total>=5 && s.score<70).slice(0,2);
  const metrics = [
    ["总刷题数",data.total,"按题目去重"],["AC 题数",data.solved,"通过率 "+percent(data.solved,data.total)],
    ["一次 AC 率",percent(data.first,data.total),data.first+" 题一次通过"],
    ["平均解题时间",duration(data.seconds),data.timed+" 题有有效计时"],
    ["当前 Rating",data.rating ?? "未定级",data.ratings.length+" 场评分记录"],
  ];
  return <div className="analytics">
    <section className="panel metrics" aria-label="个人训练数据概览">
      {metrics.map(([label,value,hint]) => <div key={label}><span>{label}</span><strong>{value}</strong><small>{hint}</small></div>)}
    </section>
    {!data.total && <p className="muted">暂无可统计的已判定题目。同步提交记录后可查看能力画像。</p>}
    <div className="analysis-grid">
      <Activity data={data} onViewDay={onViewDay}/>
      <Trends data={data}/>
      <Radar skills={skills}/>
      <Difficulty data={data}/>
    </div>
    {data.followUps.length > 0 && <FollowUps items={data.followUps} {...navigation}/>}
    <section className="panel skill-report">
      <div className="section-heading"><h2>薄弱知识点分析</h2><small>按综合分从低到高</small></div>
      <p>{weak.length ? "建议优先练习"+weak.map(s=>topics[s.tag]).join("、")+"，从接近当前 Rating 的题目开始。" :
        ordered[0].total<5 ? "每个方向至少尝试 5 题后再评估。" : "目前有足够样本的方向均达到良好水平。"}</p>
      <PracticeSuggestions skills={ordered} links={data.practiceLinks} onViewBacklog={onViewBacklog}/>
      <div className="table-scroll"><table><thead><tr>{["算法方向","尝试题数","平均难度","通过率","一次 AC 率","平均耗时","计时题数","综合分","评估"].map(t=><th key={t}>{t}</th>)}</tr></thead>
        <tbody>{ordered.map(s=><tr key={s.tag}><th scope="row">{topics[s.tag]}</th><td>{s.total}</td>
          <td>{s.difficulty ?? "—"}</td><td>{percent(s.solved,s.total)}</td><td>{percent(s.first,s.total)}</td>
          <td>{duration(s.seconds)}</td><td>{s.timed}</td><td><strong>{s.total?s.score:"—"}</strong></td>
          <td><span className={"pill "+(s.total<5?"":s.score>=70?"ac":"needs-work")}>{level(s)}</span></td>
        </tr>)}</tbody></table></div>
      <details><summary>统计口径与评分方法</summary>
        <p>按北京时间统计已同步、能识别题号的有效判定，排除判定中和 SKIPPED。一次 AC 率为第一次有效提交就通过的题数除以尝试题数。多标签题在各方向各计一次，总数只计一次。</p>
        <p>近期训练包含今天，与此前等长的一段时间对比。有有效提交的日期计为活跃日。新尝试按第一份有效提交统计，首次通过按第一次 AC 统计，包含此前尝试过的题。一次 AC 率为新尝试中第一份提交就通过的比例，变化量用百分点表示。</p>
        <p>每天、每周分别去重。一次 AC 率按首次尝试周统计，耗时按首次 AC 周统计，仅计首次 AC 有正数本地计时的题。缺少数据的时段留空。</p>
        <p>每题通过得 55 分，第一次有效提交就通过另加 35 分。用时分为 10 × 30 ÷（30 + 分钟数），缺失时取 5。题目难度比当前 Rating 每高或低 40 分，得分相应加减 1 分，最多调整 15 分，未定级不调整。单题分限制在 0–100。</p>
        <p>近 90 天首次尝试的题权重为 1.5，其余为 1。加入 5 个 50 分的参考样本后取加权平均。实际不足 5 题不定级。80 分起熟练，70 分起良好，60 分起待提升，45 分起薄弱，更低为重点加强。评分仅供练习参考。</p>
      </details>
    </section>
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
