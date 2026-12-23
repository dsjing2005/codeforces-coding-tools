import { topicLabels } from "./topics";

export type Counts = { total: number; solved: number };
export type Summary = Counts & { first: number; firstKnown?: number; timed: number; seconds: number | null };
export type ActivityDay = Counts & { day: string; started: number; first: number; firstKnown?: number };
export type Skill = Summary & { tag: string; difficulty: number | null; score: number };
export type UnsolvedProblem = {
  contest: number; index: string; title: string; difficulty: number | null; attempts: number; day: string;
};

export const percent = (n: number, total: number) => total ? (100*n/total).toFixed(1) + "%" : "—";
// Snapshots from older servers do not include the confirmed denominator.
export const firstSamples = (s: Pick<Summary, "total" | "firstKnown">) => s.firstKnown ?? s.total;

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

export function level(s: Skill) {
  if (firstSamples(s) < 5) return "样本不足";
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
  ordered.sort((a,b) => Number(firstSamples(a) < 5) - Number(firstSamples(b) < 5) ||
    (firstSamples(a) < 5 ? firstSamples(b) - firstSamples(a) : a.score - b.score));
  const weak = ordered.filter(s => firstSamples(s) >= 5 && s.score < 70).slice(0, 2);
  return { ordered, weak };
}
