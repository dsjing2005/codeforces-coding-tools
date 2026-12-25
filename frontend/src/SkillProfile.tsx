import { useState } from "react";
import { problemUrl } from "./api";
import { firstSamples, level, minimumSamples, percent, skillProfile,
  type ProfilePeriod, type Skill, type UnsolvedProblem } from "./analyticsData";
import { topicLabels } from "./topics";

export type BacklogNavigation = { onViewBacklog: (topic: string) => void };
export type SkillProps = BacklogNavigation & { skills: Skill[]; links: Record<string, UnsolvedProblem[]> };

export function SkillBreakdown({ skill, period }: { skill: Skill; period: ProfilePeriod }) {
  const { current, previous, delta, parts } = skillProfile(skill, period);
  const { total, first, firstKnown, solved, difficulty } = current;
  if (!total) return <p>近 {period} 天没有新尝试的{topicLabels[skill.tag]}题。可切换到全部记录查看历史表现。</p>;
  return <div className="skill-breakdown">
    <div className="skill-rates">
      <div><small>一次 AC 率</small><strong>{percent(first, firstKnown)}</strong>
        <small>{firstKnown ? `${first} / ${firstKnown} 题` : "暂无已判定首交"}</small></div>
      <div><small>通过率</small><strong>{percent(solved, total)}</strong>
        <small>{solved} / {total} 题</small></div>
      <div><small>平均难度</small><strong>{difficulty ?? "—"}</strong><small>仅计定级题</small></div>
    </div>
    <div className="skill-strip" aria-hidden="true">
      {parts.map(({key,count}) => count > 0 &&
        <span key={key} data-result={key} style={{ flexGrow: count }}/>)}
    </div>
    <div className="skill-legend">{parts.map(({key,label,count}) =>
      <span key={key}><i data-result={key}/>{label} <b>{count}</b></span>)}</div>
    {total > firstKnown && <p>{total-firstKnown} 题首交待判，暂不计入一次 AC 率和综合分。</p>}
    {previous && <p>{previous.firstKnown ? `此前 ${period} 天一次 AC 率为 ${percent(previous.first, previous.firstKnown)}（${previous.first} / ${previous.firstKnown} 题）。`
      : `此前 ${period} 天没有已判定的首交。`}
      {delta === null ? `两期各有至少 ${minimumSamples} 题首交已判定后再比较。` :
        delta === 0 ? "两期持平。" :
        <strong className={delta > 0 ? "gain" : "decline"}>本期{delta > 0 ? "提高" : "下降"} {Math.abs(delta)} 个百分点。</strong>}
      {previous.difficulty !== null && difficulty !== null && previous.difficulty !== difficulty &&
        `平均难度从 ${previous.difficulty} 变为 ${difficulty}。`}
    </p>}
    {period !== "all" && <small>按首次有效提交日期分组，跨期补过仍计入原时段。</small>}
  </div>;
}

function PracticeSuggestions({ skill, links, onViewBacklog }: Omit<SkillProps,"skills"> & {skill: Skill}) {
  const pending = skill.total - skill.solved;
  const problems = links[skill.tag] ?? [];
  return <div className="practice-suggestions">
    <div className="section-heading"><h3>待补题目</h3><small>全部记录 · 最近尝试优先</small></div>
    {problems.length > 0 && <ul>{problems.map(problem =>
      <li key={problem.contest + "/" + problem.index}>
        <a href={problemUrl(problem.contest, problem.index)} target="_blank" rel="noreferrer">
          <strong>{problem.contest}{problem.index}</strong> {problem.title}
        </a>
        <small>{problem.difficulty ?? "未定级"} · 已尝试 {problem.attempts} 次
          {!!problem.pending && ` · 另有 ${problem.pending} 次判定中`} · {problem.day}</small>
      </li>)}</ul>}
    {pending ? <button className="button small" onClick={() => onViewBacklog(skill.tag)}>
      查看{topicLabels[skill.tag]}全部待补题（{pending}）
    </button> : <p>这个方向的已统计题目均已通过。
      {!!skill.afterRetry && `其中 ${skill.afterRetry} 题在再次提交后通过，可以对照首交和首次 AC 找出关键改动。`}</p>}
  </div>;
}

export function SkillProfile({ skills, ...props }: SkillProps) {
  const [chosen, setChosen] = useState("");
  const [period, setPeriod] = useState<ProfilePeriod>("all");
  const available = skills.filter(s => s.total > 0);
  const skill = available.find(s => s.tag === chosen) ?? available[0];
  if (!skill) return null;
  return <div className="skill-profile">
    <div className="section-heading">
      <div className="skill-focus">
        <select aria-label="查看算法方向" value={skill.tag} onChange={event => setChosen(event.target.value)}>
          {available.map(s => <option key={s.tag} value={s.tag}>{topicLabels[s.tag]}（{s.total} 题）</option>)}
        </select>
        <small>累计评估 · {firstSamples(skill) > 0 && `${skill.score} 分 · `}{level(skill)} · {firstSamples(skill)} 题参与评分</small>
      </div>
      {skill.windows && <div className="trend-tabs" role="group" aria-label="能力画像统计时段">
        {(["all", 30, 90] as const).map(p => <button key={p} aria-pressed={period === p}
          onClick={() => setPeriod(p)}>{p === "all" ? "全部" : `近 ${p} 天`}</button>)}
      </div>}
    </div>
    <div className="skill-detail" aria-live="polite">
      <SkillBreakdown skill={skill} period={skill.windows ? period : "all"}/>
      <PracticeSuggestions skill={skill} {...props}/>
    </div>
  </div>;
}
