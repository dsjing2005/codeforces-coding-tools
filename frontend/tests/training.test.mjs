import assert from "node:assert/strict";
import { test } from "node:test";
import { load, render } from "./render.mjs";

const { progress } = await load("/src/training/progress.ts");
const { TrainingCase, TrainingPanel } = await load("/src/training/Training.tsx");
const { practicePage, trainingPage, trainingReview, reviewBackLabel } = await load("/src/navigation.ts");
const { example } = await load("/src/training/example.ts");
const original = example.detail;
const [a,b] = original.exercises;

test("teaching example is isolated from actual reviews, links and actions", () => {
  const html = render(TrainingCase, {item:example.cases[0],detail:original});
  assert.match(html, /如何发现.*个人反馈.*提交差异.*首次 AC 代码.*如何训练.*有没有改善/s);
  assert.match(html, /本组表现改善/);
  assert.match(html, /3 次 · 已通过.*2 次 · 已通过.*1 次 · 已通过/s);
  assert.doesNotMatch(html, /href=|<button|NaN/);
  const result = progress(original);
  assert.deepEqual([result.count,result.first,result.passed],[2,1,2]);
});

test("no comparable results never render a zero over zero chart", () => {
  const html = render(TrainingCase, {item:example.cases[0],detail:{...original,exercises:[]}});
  assert.match(html, /等待补练/);
  assert.doesNotMatch(html, /0 \/ 0|training-chart|training-attempts/);
});

test("strict comparisons exclude unrelated, repeated, skipped, pending and out-of-range exercises", () => {
  const exercises = [a,a,{...b,prior:true},{...b,rating:1400},{...b,matched:false},
    {...b,outcome:"skipped"},{...b,pending:1},{...b,attempts:0},{...b,rating:null}];
  const state = progress({...original,exercises});
  assert.equal(state.count,1);
  assert.equal(state.label,"还需更多样本");
  assert.deepEqual(state.rows.map(row=>row.excluded), [null,"重复布置","以前尝试过","难度差超过 100 分",
    "仅同主题","已跳过","等待判题","暂无有效提交","缺少难度"]);
  assert.equal(progress({...original,exercises:[]}).label,"等待补练");
  assert.equal(progress({...original,pending:1}).baseline,false);
  assert.equal(progress({...original,attempts:0,accepted:false}).positive,false);
});

test("stalled exercises remain in the denominator, late ACs count, first try is a ceiling", () => {
  const state = progress({...original,exercises:[a,{...b,outcome:"blocked",attempts:3}]});
  assert.equal(state.count,2);
  assert.equal(state.passed,1);
  assert.equal(state.label,"部分题有改善");
  assert.equal(progress({...original,attempts:1}).label,"一次通过表现有波动");
  assert.equal(progress({...original,attempts:1,exercises:[{...a,attempts:1},b]}).label,"保持一次通过");
  assert.equal(progress({...original,accepted:false,attempts:2,exercises:[a,{...b,late:true}]}).positive,true);
  assert.equal(progress({...original,accepted:false,attempts:1}).positive,false);
});

test("real results expose the review links and escape stored text", () => {
  const html = render(TrainingCase, {item:{...example.cases[0],contest:474},open:()=>{},
    detail:{...original,model:"deepseek",summary:"<script>x</script>",exercises:[{...a,contest:600}]}});
  assert.match(html,/查看原题复盘.*DeepSeek.*problemset\/problem\/600\/B.*查看补练复盘/s);
  assert.match(html,/&lt;script&gt;/);
  assert.doesNotMatch(html,/<script>/);
});

test("skipped then accepted remains visible without contributing to improvement", () => {
  const detail = {...original,exercises:[a,{...b,skipped:true,late:true}]};
  const result = progress(detail);
  assert.equal(result.count,1);
  assert.equal(result.positive,false);
  assert.equal(result.rows[1].excluded,"已跳过");
  const html = render(TrainingCase,{item:example.cases[0],detail});
  assert.match(html,/结束后通过.*未计入比较 · 已跳过/s);
  assert.doesNotMatch(html,/本组表现改善/);
});

test("an earlier failed attempt stays in the comparison even after ordinary reassignment", () => {
  const detail = {...original,exercises:[a,{...b,outcome:"attempted",solvedDay:null,reassignedDay:"2026-12-24"}]};
  const state = progress(detail);
  assert.equal(state.count,2);
  assert.equal(state.passed,1);
  const html = render(TrainingCase,{item:example.cases[0],detail});
  assert.match(html,/2026-12-24 已重新布置.*部分题有改善/s);
});

test("unresolved baseline has no first-try claim or misleading comparison chart", () => {
  const detail = {...original,attempts:1,pending:1};
  assert.equal(progress(detail).originalFirst,false);
  const html = render(TrainingCase,{item:example.cases[0],detail});
  assert.match(html,/原题缺少可比记录/);
  assert.doesNotMatch(html,/training-chart|training-attempts|保持一次通过/);
});

test("an incomplete historical timeline cannot establish a first-try baseline", () => {
  const detail = {...original, timelineComplete:false, attempts:1, accepted:true};
  const html = render(TrainingCase,{item:example.cases[0],detail});
  assert.match(html,/历史提交记录不完整.*无法比较前后表现/s);
  assert.doesNotMatch(html,/training-chart|training-attempts|保持一次通过/);
});

test("stale links never show a different diagnosis and can recover without a page reload", () => {
  const props = {run:"9007199254740993",ready:true,open:()=>{},demo:false,error:"",back:()=>{}};
  for (const detail of [null,original]) {
    const html = render(TrainingPanel,{...props,data:{cases:example.cases,detail}});
    assert.match(html,/返回补练追踪.*选择其他诊断.*查看默认诊断.*所选诊断已不在追踪列表/s);
    assert.doesNotMatch(html,/还没有可追踪|查看原题复盘|本组表现改善/);
  }
  const failed = render(TrainingPanel,{...props,data:null,error:"加载失败"});
  assert.match(failed,/刷新记录.*查看默认诊断.*加载失败/s);
  const demo = render(TrainingPanel,{...props,demo:true,data:null,error:"加载失败"});
  assert.match(demo,/虚构示例.*本组表现改善/s);
  assert.doesNotMatch(demo,/查看原题复盘|加载失败|查看默认诊断/);
});

test("an unfinished background review has a distinct empty state and does not leak into the demo", () => {
  const props = {run:"",ready:true,open:()=>{},demo:false,error:"",pendingReviews:2,data:{cases:[],detail:null}};
  const html = render(TrainingPanel,props);
  assert.match(html,/正在处理 2 条复盘.*自动更新/s);
  assert.doesNotMatch(html,/还没有可追踪的薄弱点/);
  assert.doesNotMatch(render(TrainingPanel,{...props,demo:true}),/正在处理 2 条复盘/);
  assert.match(render(TrainingPanel,{...props,pendingReviews:0}),/还没有可追踪的薄弱点/);
});

test("review navigation preserves the displayed diagnosis and nested follow-up filter", () => {
  const restore = {filter:"late",page:3};
  const page = trainingPage("7",restore);
  const review = trainingReview(page,{id:"42",position:1},"9007199254740993");
  assert.equal(reviewBackLabel(review),"返回训练成效");
  assert.equal(review.from.run,"9007199254740993");
  assert.deepEqual(review.from.from,{section:"analytics",restore});
  assert.equal(page.run,"7");
  assert.equal(trainingReview(trainingPage(),original,"12").from.run,"12");
  assert.equal(practicePage("42","42").selected,null);
  assert.equal(practicePage("42","42",1).selected,"42");
  assert.equal(reviewBackLabel(practicePage("42","42",1,restore)),"返回补练追踪");
  assert.equal(reviewBackLabel(practicePage("42","42",1)),"返回复盘列表");
});
