import { topicLabels } from "./topics";

export type Counts = { total: number; solved: number };
export type Summary = Counts & { first: number; firstKnown?: number; timed: number; seconds: number | null };
export type ActivityDay = Counts & { day: string; started: number; first: number; firstKnown?: number };
export type ProfilePeriod = 30 | 90 | "all";
export type SkillSample = Counts & {
  first: number; firstKnown: number; afterRetry: number; difficulty: number | null;
};
type SkillWindows = Partial<Record<"recent30" | "prior30" | "recent90" | "prior90", SkillSample>>;
export type Skill = Summary & {
  tag: string; difficulty: number | null; score: number; afterRetry?: number; windows?: SkillWindows;
};
export type UnsolvedProblem = {
  contest: number; index: string; title: string; difficulty: number | null; attempts: number; pending?: number; day: string;
};

export const percent = (n: number, total: number) => total ? (100*n/total).toFixed(1) + "%" : "—";
// Snapshots from older servers do not include the confirmed denominator.
export const firstSamples = (s: Pick<Summary, "total" | "firstKnown">) => s.firstKnown ?? s.total;
export const minimumSamples = 5;

const emptySample: SkillSample = {total:0, solved:0, first:0, firstKnown:0, afterRetry:0, difficulty:null};

// A later AC does not resolve the verdict of the first submission. Never
// infer a failed first attempt by subtracting first-try ACs from all ACs.
export function skillProfile(skill: Skill, period: ProfilePeriod) {
  const current = period === "all"
    ? { ...skill, firstKnown:firstSamples(skill), afterRetry:skill.afterRetry ??
        (firstSamples(skill) === skill.total ? skill.solved - skill.first : 0) }
    : skill.windows?.[`recent${period}`] ?? emptySample;
  const previous = period === "all" ? null : skill.windows?.[`prior${period}`] ?? emptySample;
  const { total, solved, first, firstKnown, afterRetry } = current;
  const legacy = period === "all" && skill.afterRetry === undefined && firstKnown < total;
  const delta = previous && previous.firstKnown >= minimumSamples && firstKnown >= minimumSamples
    ? +(100 * (first / firstKnown - previous.first / previous.firstKnown)).toFixed(1) : null;
  const parts = [
    { key:"first", label:"一次 AC", count:first },
    { key:"retry", label:"再次提交后通过", count:afterRetry },
    { key:"unknown", label:legacy ? "其他通过" : "已通过 · 首交未确认", count:solved - first - afterRetry },
    { key:"open", label:"尚未通过", count:total - solved },
  ].filter(item => item.key === "retry" ? !legacy : item.key !== "unknown" || item.count > 0);
  return { current, previous, delta, parts };
}

export function summarize(days: ActivityDay[]) {
  let active = 0, started = 0, solved = 0, first = 0, known = 0;
  for (const day of days) {
    if (day.total) active++;
    started += day.started;
    solved += day.solved;
    first += day.first;
    known += day.firstKnown ?? day.started;
  }
  return { active, started, solved, first, rate: known ? 100 * first / known : null };
}

export const duration = (seconds: number | null) => seconds === null ? "—" :
  seconds < 60 ? seconds + " 秒" : +(seconds/60).toFixed(1) + " 分钟";

// Start at the latest measured week. An explicit selection may still inspect a gap.
export function trendIndex(series: { value: number | null }[], selected: number | null) {
  if (selected !== null) return Math.min(selected, series.length - 1);
  let i = series.length - 1;
  while (i > 0 && series[i].value === null) --i;
  return i;
}

export function level(s: Skill) {
  if (firstSamples(s) < minimumSamples) return "样本不足";
  return s.score >= 80 ? "熟练" : s.score >= 70 ? "良好" : s.score >= 60 ? "待提升" :
    s.score >= 45 ? "薄弱" : "重点加强";
}

export const radarGroups = [
  { name: "常用算法", tags: ["dp", "greedy", "graphs", "math", "data structures",
    "binary search", "strings", "constructive algorithms", "two pointers"] },
  { name: "实现与搜索", tags: ["implementation", "brute force", "sortings", "dfs and similar", "bitmasks", "divide and conquer"] },
  { name: "专题", tags: ["trees", "geometry", "games", "number theory", "combinatorics"] },
];

export function rankSkills(skills: Skill[]) {
  const samples = new Map(skills.map(s => [s.tag, s]));
  const ordered = Object.keys(topicLabels).map(tag => samples.get(tag) ??
    { tag, total: 0, solved: 0, first: 0, timed: 0, seconds: null, difficulty: null, score: 0 });
  ordered.sort((a,b) => Number(firstSamples(a) < minimumSamples) - Number(firstSamples(b) < minimumSamples) ||
    (firstSamples(a) < minimumSamples ? firstSamples(b) - firstSamples(a) : a.score - b.score));
  const rated = ordered.filter(s => firstSamples(s) >= minimumSamples);
  const weak = rated.filter(s => s.score < 70).slice(0, 2);
  const strong = rated.filter(s => s.score >= 70).sort((a,b) => b.score - a.score || firstSamples(b) - firstSamples(a)).slice(0,2);
  return { ordered, rated, weak, strong };
}
