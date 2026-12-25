import assert from "node:assert/strict";
import { test } from "node:test";
import { load, render } from "./render.mjs";

const { SyncPanel } = await load("/src/SyncPanel.tsx");
const { Records, initialFilter } = await load("/src/Records.tsx");
const { useDashboard } = await load("/src/useDashboard.ts");
const panel = (sources, submissions) => render(SyncPanel, {
  sync: { sources, submissions }, sourceConfigured: true,
});

test("source coverage is separate from sync completion", () => {
  const checkpoint = { complete: true, coverage: { cached: 4, total: 7 } };
  const partial = panel({ status: "ready", checkpoint });
  assert.match(partial, /部分缺失/);
  assert.match(partial, /本地已保存 4 \/ 7 份源码/);
  assert.match(partial, /查看缺少源码的提交（3）/);
  assert.doesNotMatch(panel({ status: "running", checkpoint }), /部分缺失|已保存 4/);
  assert.doesNotMatch(panel({ status: "ready", checkpoint: { complete: true } }), /部分缺失|已保存/);
});

test("only a subsequent successful public sync confirms fallback", () => {
  const failed = { status: "failed", started: 10, error: "源码请求失败" };
  assert.doesNotMatch(panel(failed, { status: "ready", success: 8 }), /判题结果已更新/);
  assert.match(panel(failed, { status: "ready", success: 11 }), /判题结果已更新/);
  assert.doesNotMatch(panel(failed, { status: "failed", success: 11 }), /判题结果已更新/);
});

test("historical retries distinguish pages checked from verified source recovery", () => {
  const checkpoint = {complete: true, coverage: {cached: 503, total: 550},
    repair: {checked: 2, total: 12, recovered: 1}};
  const running = panel({status: "running", checkpoint});
  assert.match(running, /正在补查历史源码/);
  assert.match(running, /历史补查进度 2 \/ 12，补回 1 份源码/);
  assert.doesNotMatch(running, /正在检查新增|本地已保存|最后一页/);
  const completed = panel({status: "ready", checkpoint});
  assert.match(completed, /部分历史记录未覆盖/);
  assert.match(completed, /缺少源码的提交（47）/);
  assert.doesNotMatch(panel({status:"ready"}, {status:"running", checkpoint}), /历史补查进度/);
  const failed = panel({status: "failed", checkpoint, error: "连接中断"});
  assert.match(failed, /连接中断/);
  assert.match(failed, /补回 1 份源码/);
  assert.doesNotMatch(failed, /最后一页/);
});

test("missing sources can be filtered independently of verdict", () => {
  const html = render(Records, {
    filter: { ...initialFilter, type: "submissions", status: "ac", source: "missing" }, revision: "1",
  });
  assert.match(html, /value="ac" selected=""/);
  assert.match(html, /value="missing" selected=""/);
});

test("rapid timer switches stay ordered and a missing response only triggers a read", async t => {
  let action;
  render(function Dashboard() {
    action = useDashboard().action;
    return null;
  }, {});
  const pending = Promise.withResolvers();
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.ok(options.signal instanceof AbortSignal);
    if (!options.body) {
      requests.push(url);
      return Response.json({ session: { id: "17", items: [] } });
    }
    const { position } = JSON.parse(options.body);
    requests.push(position);
    if (position === 1) await pending.promise;
    if (position === 2) throw new DOMException("timeout", "TimeoutError");
    return Response.json({ id: "17", items: [{ position, running: true }] });
  });
  const start = position => action("/api/practice/action", { id: "17", action: "start", position });
  const switches = [start(1), start(2), start(3)];
  assert.deepEqual(requests, [1]);
  pending.resolve();
  assert.deepEqual(await Promise.all(switches), [true, false, true]);
  assert.deepEqual(requests, [1, 2, "/api/dashboard?history=0&coverage=0", 3]);
});
