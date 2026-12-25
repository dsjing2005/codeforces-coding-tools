import assert from "node:assert/strict";
import { test } from "node:test";
import { load, render } from "./render.mjs";

const { topicLabels } = await load("/src/topics.ts");
const { firstSamples, level, rankSkills, radarGroups, summarize, skillProfile, trendIndex } = await load("/src/analyticsData.ts");
const { SkillBreakdown, SkillProfile } = await load("/src/SkillProfile.tsx");
const { Radar, SkillReport, SkillTable } = await load("/src/SkillReport.tsx");
const { PracticeFeedback } = await load("/src/PracticeFeedback.tsx");
const { FollowUps } = await load("/src/FollowUps.tsx");
const { followUpPage } = await load("/src/followUpData.ts");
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
  const links = { trees: [{ contest: 123, index: "A", title: "Example", attempts: 3, pending: 2, day: "2026-01-01" }] };
  const html = render(SkillReport, { skills, links });
  assert.match(html, /建议优先练习树，/);
  assert.match(html, /优势方向 · 动态规划 70 分/);
  assert.match(html, /2 \/ 20 个方向可评估/);
  assert.match(html, /查看树全部待补题（5）/);
  assert.match(html, /已尝试 3 次 · 另有 2 次判定中/);
  assert.match(html, /problemset\/problem\/123\/A/);
  assert.doesNotMatch(render(SkillReport, { skills: [], links: {} }), /建议优先练习|待补题目|NaN/);
});

test("unresolved first submissions do not count as losses, wins, or rating samples", () => {
  const skill = {...sample("dp", 5, 41), first:2, solved:3, firstKnown:4};
  assert.equal(level(skill), "样本不足");
  assert.deepEqual(rankSkills([skill]).weak, []);
  assert.equal(firstSamples(sample("dp", 7, 55)), 7);
  const report = render(SkillReport, {skills:[skill], links:{}});
  assert.doesNotMatch(report, /优势方向|已通过 · 首交未确认/);
  assert.match(render(SkillTable,{skills:[skill]}), /50\.0%/);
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

test("trends open on the latest measured value including zero and allow selecting gaps", () => {
  const series = [80,0,null,null].map(value => ({value}));
  assert.equal(trendIndex(series,null),1);
  assert.equal(trendIndex(series,2),2);
  assert.equal(trendIndex(series,9),3);
  assert.equal(trendIndex([],null),-1);
});

test("topic cohorts compare confirmed first attempts and keep delayed verdicts separate", () => {
  const recent30 = {total:8, firstKnown:6, first:4, solved:6, afterRetry:1, difficulty:1350};
  const prior30 = {total:5, firstKnown:5, first:2, solved:4, afterRetry:2, difficulty:1200};
  const skill = {...sample("dp", 13, 65), firstKnown:11, first:6, solved:10, afterRetry:3,
    windows:{recent30,prior30}};
  const view = skillProfile(skill, 30);
  assert.equal(view.delta, 26.7);
  assert.deepEqual(view.parts.map(part => part.count), [4,1,1,2]);
  assert.equal(skillProfile(skill,"all").delta, null);
  assert.deepEqual(skillProfile(skill,"all").parts.map(part => part.count), [6,3,1,3]);
  const html = render(SkillBreakdown, {skill,period:30});
  assert.match(html, /66\.7%.*75\.0%.*1350/);
  assert.match(html, /已通过 · 首交未确认/);
  assert.match(html, /2 题首交待判/);
  assert.match(html, /本期提高 26\.7 个百分点/);
  assert.match(render(SkillBreakdown, {skill,period:90}), /近 90 天没有新尝试/);
  const profile = render(SkillProfile, {skills:[skill],links:{}});
  assert.match(profile, /近 30 天.*近 90 天/);
  assert.match(profile, /查看动态规划全部待补题（3）/);
});

test("sparse topic history suppresses changes in either direction and zero denominators", () => {
  const many = {total:5, firstKnown:5, first:3, solved:4, afterRetry:1, difficulty:null};
  const few = {...many, firstKnown:4};
  const skill = {...sample("trees",10,70),windows:{recent90:many,prior90:few}};
  assert.equal(skillProfile(skill,90).delta,null);
  skill.windows = {recent90:few,prior90:many};
  assert.equal(skillProfile(skill,90).delta,null);
  skill.windows.recent90 = {total:1,firstKnown:0,first:0,solved:1,afterRetry:0,difficulty:null};
  const html = render(SkillBreakdown,{skill,period:90});
  assert.match(html, /再比较/);
  assert.doesNotMatch(html, /提高|下降|NaN|Infinity/);
  skill.windows.recent90 = {...many,first:2};
  assert.match(render(SkillBreakdown,{skill,period:90}), /下降 20 个百分点/);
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

test("follow-up links require an exact diagnosis and restored pages clamp after sync", () => {
  const item = {id:"7",position:1,contest:706,index:"B",title:"Exercise",state:"late",solvedDay:"2026-01-01"};
  const items = Array.from({length:6},(_,i)=>({...item,id:String(i),run:i===5?"9007199254740993":null}));
  const restore = {filter:"late",page:2};
  assert.match(render(FollowUps,{items,restore}),/训练成效.*第 2 \/ 2 页/s);
  const remaining = items.slice(0,5);
  assert.doesNotMatch(render(FollowUps,{items:remaining,restore}),/训练成效/);
  assert.equal(followUpPage(remaining,restore).page,1);
  assert.deepEqual(followUpPage(items,restore).rows,[items[5]]);
});

test("a new ordinary assignment closes old follow-ups without hiding delayed verdicts", () => {
  const base = {position:1,contest:706,index:"B",title:"Exercise",state:"attempted",solvedDay:null};
  const closed = {...base,id:"1",reassignedDay:"2026-12-24"};
  const active = {...base,id:"2"};
  const judging = {...closed,id:"3",state:"judging",pending:1};
  const solved = {...base,id:"4",state:"accepted",solvedDay:"2026-12-23",pending:1};
  const items = [closed,active,judging,solved];
  const restore = {filter:"judging",page:1};
  const {groups,rows} = followUpPage(items,restore);
  assert.deepEqual(groups.pending,[active]);
  assert.deepEqual(groups.accepted,[solved]);
  assert.deepEqual(rows,[judging,solved]);
  const html = render(FollowUps,{items,restore});
  assert.match(html,/有待判 2.*2026-12-24 已重新布置.*组内通过/s);
  assert.match(html,/判定更新后才能确认是否一次通过/);
});
