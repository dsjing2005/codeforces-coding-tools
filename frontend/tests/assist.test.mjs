import assert from "node:assert/strict";
import { test } from "node:test";
import { load, render } from "./render.mjs";

const { assistRequest, nextHint } = await load("/src/useAssist.ts");
const { AssistResult } = await load("/src/Assist.tsx");

const hint = {
  id: "9007199254740993", level: 1, state: "done", model: "deepseek-flash", source: "official",
  version: "assist-v1", metrics: {}, result: {hint: "核对相等时的条件", question: "等号放在哪边？"},
};
const show = run => render(AssistResult, {run, nextLabel: "云端 DeepSeek", saved: "", disabled: false});

test("cfdb hints and historical results keep the correct source", () => {
  assert.match(show({...hint, source:"cfdb"}), /cfdb 英文题面快照/);
  assert.match(show({...hint, stale:true, resultSource:"cfdb"}), /上次成功结果.*cfdb 英文题面快照/);
});

test("generation uses the visible run for that hint level or solution only", () => {
  const runs = [hint, {id: "42", level: 0}];
  const request = level => assistRequest(runs, level, "deepseek-flash", "new_request");
  assert.equal(request(1).expectedRun, hint.id);
  assert.equal(request(0).expectedRun, "42");
  assert.equal(request(0).role, "solver");
  assert.equal(request(2).role, "hint");
  assert.equal(request(2).expectedRun, null);
  assert.equal(request(2).expectedModel, "deepseek-flash");
});

test("cancel controls disappear after dispatch for hints and solutions", () => {
  const queued = {...hint, state: "queued", canCancel: true, result: null};
  assert.match(show(queued), /排队中.*取消生成/);
  assert.match(show({...queued, state:"running"}), /准备材料中.*取消生成/);
  const sent = show({...queued, level: 0, state:"running", cloudStarted:true, canCancel:false});
  assert.match(sent, /已发送至云端/);
  assert.doesNotMatch(sent, /取消生成|重新生成|重试/);
  const local = show({...queued, state:"running", model:"qwen-feedback", canCancel:false});
  assert.match(local, /生成中/);
  assert.doesNotMatch(local, /取消生成/);
});

test("a cancelled replacement preserves the previous hint and allows progression", () => {
  const cancelled = {...hint, state: "cancelled", error: "已取消本次生成", stale: true,
    resultModel: "qwen-feedback", resultSource: "manual"};
  const html = show(cancelled);
  assert.match(html, /已取消本次生成/);
  assert.match(html, /上次成功结果（本地 Qwen · 手动题面）/);
  assert.match(html, /核对相等时的条件/);
  assert.doesNotMatch(html, /本次耗时|取消生成|role="alert"/);
  assert.equal(nextHint([cancelled]), 2);
  assert.equal(nextHint([{...cancelled, result:null}]), undefined);
  assert.equal(nextHint([{...cancelled, state:"running"}]), undefined);
  assert.equal(nextHint([{...hint, level:0}]), 1);
  assert.equal(nextHint([hint, {...hint,level:2}, {...hint,level:3}]), undefined);
});
