import { useState } from "react";
import { problemUrl } from "./api";
import { topicLabels as topics } from "./topics";
import { percent, duration, firstSamples, level, rankSkills, radarGroups, type Skill, type UnsolvedProblem } from "./analyticsData";

export function Radar({ skills }: { skills: Skill[] }) {
  const [group, setGroup] = useState(0);
  const { name, tags } = radarGroups[group];
  const axes = tags.map(tag => skills.find(s => s.tag === tag && firstSamples(s) > 0));
  const scores = axes.map((s,i) => s && point(i, s.score * 1.1));
  function point(i: number, radius: number) {
    const a = 2*Math.PI*i/axes.length;
    return [200 + radius*Math.sin(a), 162 - radius*Math.cos(a)];
  }
  const polygon = (values: number[]) => values.map((v,i) => point(i,v).join(",")).join(" ");
  return <section className="panel">
    <div className="section-heading"><h2>算法能力雷达</h2><small>综合分 · 评分题数</small></div>
    <div className="trend-tabs" role="group" aria-label="雷达图方向">
      {radarGroups.map(({name}, i) => <button key={name} aria-pressed={group === i}
        onClick={() => setGroup(i)}>{name}</button>)}
    </div>
    <svg className="radar" viewBox="0 0 400 324" role="img"
      aria-label={name + "，" + tags.length + " 个方向的评分和题数，详细数据见薄弱知识点分析"}>
      {[110,88,66,44,22].map(r => <polygon key={r} points={polygon(axes.map(() => r))}
        fill="#f6f9fd" stroke="#d4deeb" />)}
      {axes.map((s,i) => {
        const [x,y] = point(i,110), [tx,ty] = point(i,140);
        return <g key={tags[i]}>
          <line x1="200" y1="162" x2={x} y2={y} stroke="#d4deeb" />
          <text x={tx} y={ty-3} textAnchor="middle" fontSize="13" fontWeight="600" fill="#243858">
            {topics[tags[i]]}<tspan x={tx} dy="16" fontSize="12" fill="#58677d">{s?.score ?? "—"} · {s ? firstSamples(s) : 0} 题</tspan>
          </text>
        </g>;
      })}
      {scores.every(Boolean) ?
        <polygon points={scores.map(p => p?.join(",")).join(" ")} fill="#277fbd30" stroke="#226aaa" strokeWidth="2" /> :
        scores.map((p, i) => {
          const next = scores[(i+1) % scores.length];
          return p && next && <line key={tags[i]} x1={p[0]} y1={p[1]} x2={next[0]} y2={next[1]}
            stroke="#226aaa" strokeWidth="2"/>;
        })}
      {axes.map((s,i) => {
        if (!s) return null;
        const [cx,cy] = point(i,s.score*1.1);
        return <circle key={s.tag} cx={cx} cy={cy} r="4" fill={firstSamples(s)<5 ? "#fff" : "#226aaa"} stroke="#226aaa">
          <title>{`${topics[s.tag]} · ${s.score} 分 · ${level(s)}`}</title></circle>;
      })}
    </svg>
    <small>空心点表示不足 5 题，仅供参考。无样本方向不评分。</small>
  </section>;
}

export type BacklogNavigation = { onViewBacklog: (topic: string) => void };

type SkillProps = BacklogNavigation & { skills: Skill[]; links: Record<string, UnsolvedProblem[]> };

function PracticeSuggestions({ skills, links, onViewBacklog }: SkillProps) {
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

export function SkillReport({ skills, links, onViewBacklog }: SkillProps) {
  const { ordered, weak } = rankSkills(skills);
  return <section className="panel skill-report">
    <div className="section-heading"><h2>薄弱知识点分析</h2><small>按综合分从低到高</small></div>
    <p>{weak.length ? "建议优先练习"+weak.map(s=>topics[s.tag]).join("、")+"，从接近当前 Rating 的题目开始。" :
      firstSamples(ordered[0])<5 ? "单个方向至少有 5 题首交已判定后再评估。" : "目前有足够样本的方向均达到良好水平。"}</p>
    <PracticeSuggestions skills={ordered} links={links} onViewBacklog={onViewBacklog}/>
    <div className="table-scroll"><table><thead><tr>{["算法方向","尝试题数","平均难度","通过率","一次 AC 率","平均耗时","计时题数","综合分","评估"].map(t=><th key={t}>{t}</th>)}</tr></thead>
      <tbody>{ordered.map(s=><tr key={s.tag}><th scope="row">{topics[s.tag]}</th><td>{s.total}</td>
        <td>{s.difficulty ?? "—"}</td><td>{percent(s.solved,s.total)}</td><td>{percent(s.first,firstSamples(s))}</td>
        <td>{duration(s.seconds)}</td><td>{s.timed}</td><td><strong>{firstSamples(s)?s.score:"—"}</strong></td>
        <td><span className={"pill "+(firstSamples(s)<5?"":s.score>=70?"ac":"needs-work")}>{level(s)}</span></td>
      </tr>)}</tbody></table></div>
    <details><summary>统计口径与评分方法</summary>
      <p>按北京时间统计已同步、能识别题号的有效判定，忽略 SKIPPED。首交仍在判题时，后续已确认的通过记录照常统计，该题暂不计入一次 AC 率和综合分。多标签题在各方向各计一次，总数只计一次。</p>
      <p>近期训练包含今天，与此前等长的一段时间对比。有有效提交的日期计为活跃日。新尝试按第一份有效提交统计，首次通过按第一次 AC 统计，包含此前尝试过的题。一次 AC 率为新尝试中第一份提交就通过的比例，变化量用百分点表示。</p>
      <p>每天、每周分别去重。一次 AC 率按首次尝试周统计，耗时按首次 AC 周统计，仅计首次 AC 有正数本地计时的题。缺少数据的时段留空。</p>
      <p>每题通过得 55 分，第一次有效提交就通过另加 35 分。用时分为 10 × 30 ÷（30 + 分钟数），缺失时取 5。题目难度比当前 Rating 每高或低 40 分，得分相应加减 1 分，最多调整 15 分，未定级不调整。单题分限制在 0–100。</p>
      <p>近 90 天首次尝试的题权重为 1.5，其余为 1。加入 5 个 50 分的参考样本后取加权平均。实际不足 5 题不定级。80 分起熟练，70 分起良好，60 分起待提升，45 分起薄弱，更低为重点加强。评分仅供练习参考。</p>
    </details>
  </section>;
}
