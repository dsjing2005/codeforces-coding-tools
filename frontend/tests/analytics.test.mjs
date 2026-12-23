import assert from "node:assert/strict";
import { test } from "node:test";
import { load, render } from "./render.mjs";

const { topicLabels } = await load("/src/topics.ts");
const { firstSamples, level, rankSkills, radarGroups, summarize } = await load("/src/analyticsData.ts");
const { Radar, SkillReport } = await load("/src/SkillReport.tsx");
const { PracticeFeedback } = await load("/src/PracticeFeedback.tsx");
const { FollowUps } = await load("/src/FollowUps.tsx");
const { overdueItems } = await load("/src/practiceSession.ts");
const { Elapsed } = await load("/src/PracticeClock.tsx");

function sample(tag, total, score) {
  return { tag, total, score, solved: 0, first: 0, timed: 0, seconds: null, difficulty: 1200 };
}

test("radar groups cover each topic once and gaps never draw a zero score", () => {
  const tags = radarGroups.flatMap(group => group.tags);
  assert.equal(tags.length, 20);
  assert.deepEqual(tags.sort(), Object.keys(topicLabels).sort());
  const skills = radarGroups[0].tags.map(tag => sample(tag, 6, 72));
  const partial = render(Radar, { skills: skills.slice(1) });
  assert.equal(partial.match(/<circle /g).length, 8);
  assert.match(partial, /— · 0 题/);
  assert.doesNotMatch(partial, /#277fbd30|NaN/);
  assert.match(render(Radar, { skills }), /#277fbd30/);
});

test("new topics appear in weak areas and backlog, with sparse samples excluded from ratings", () => {
  const skills = [sample("dp", 10, 70), sample("trees", 5, 48), sample("geometry", 4, 11)];
  const { ordered, weak } = rankSkills(skills);
  assert.equal(ordered.length, 20);
  assert.deepEqual(weak.map(s => s.tag), ["trees"]);
  assert.deepEqual(rankSkills([]).weak, []);
  const links = { trees: [{ contest: 123, index: "A", title: "Example", attempts: 3, day: "2026-01-01" }] };
  const html = render(SkillReport, { skills, links });
  assert.match(html, /建议优先练习树，/);
  assert.match(html, /查看树全部待补题（5）/);
  assert.match(html, /problemset\/problem\/123\/A/);
  assert.doesNotMatch(render(SkillReport, { skills: [], links: {} }), /建议优先练习|待补题目|NaN/);
});

test("unresolved first submissions do not count as losses, wins, or rating samples", () => {
  const skill = {...sample("dp", 5, 41), first:2, solved:3, firstKnown:4};
  assert.equal(level(skill), "样本不足");
  assert.deepEqual(rankSkills([skill]).weak, []);
  assert.equal(firstSamples(sample("dp", 7, 55)), 7);
  const report = render(SkillReport, {skills:[skill], links:{}});
  assert.match(report, /60\.0%/);
  assert.match(report, /50\.0%/);
  assert.doesNotMatch(report, /40\.0%|NaN/);
  const noScores = render(Radar, {skills:[{...skill, firstKnown:0}]});
  assert.doesNotMatch(noScores, /<circle |41 ·/);
  const pending = {total:1, started:1, solved:1, first:0, firstKnown:0};
  assert.equal(summarize([pending]).rate, null);
  assert.deepEqual(summarize([pending, {total:2, started:2, solved:1, first:1}]),
    {active:2, started:3, solved:2, first:1, rate:50});
});

test("a confirmed AC with an earlier pending attempt is not called a first-try solve", () => {
  const feedback = {contest:123, index:"A", rating:1200, aim:1200, outcome:"accepted", attempts:1, pending:1};
  const provisional = render(PracticeFeedback, {feedback, rating:1200});
  assert.match(provisional, /已通过.*1 次更早的提交待判/);
  assert.doesNotMatch(provisional, /首次提交通过/);
  assert.match(render(PracticeFeedback, {feedback:{...feedback, pending:0}, rating:1200}), /首次提交通过/);
  const follow = render(FollowUps, {items:[{...feedback, state:"accepted", solvedDay:"2026-01-01", id:"7", position:1}]});
  assert.match(follow, /有效提交 1 次 · 1 次待判/);
  assert.match(follow, /组内通过/);
});

test("clock only advances active items and ignores closed, skipped, solved and acknowledged reminders", () => {
  const item = { elapsed: 1799, acceptedAt: null, running: true };
  const session = { end: null, reminderAfter: 1800, items: [
    item, { ...item, running: false }, { ...item, skipped: true },
    { ...item, acceptedAt: 1 }, { ...item, reminderAcknowledged: true },
  ] };
  assert.deepEqual(overdueItems(session, 0), []);
  assert.deepEqual(overdueItems(session, 1), [item]);
  assert.deepEqual(overdueItems({ ...session, end: 5 }, 1), []);
  assert.equal(render(Elapsed, { items: [item, { elapsed: 1802 }] }), "01:00:01");
});
