import assert from "node:assert/strict";
import { test } from "node:test";
import { load, render as renderComponent } from "./render.mjs";

const { splitStatement, StatementStatus, ManualStatement } = await load("/src/Statement.tsx");

test("manual text keeps inequality signs, constraints and sample lines", () => {
  const en = "Compare i < j\r\nInput\r\nTwo indices\r\nOutput\r\nYES\r\nExample\r\n1 2";
  assert.deepEqual(splitStatement(en), {
    description: "Compare i < j", input: "Two indices", output: "YES\r\nExample\r\n1 2", examples: [],
  });
  assert.deepEqual(splitStatement("找不同的数\n输入格式：\nn 个数\n输出格式：\n一对下标"), {
    description: "找不同的数", input: "n 个数", output: "一对下标", examples: [],
  });
  const partial = "Input is part of a sentence.\nOutput\n1";
  assert.equal(splitStatement(partial).description, partial);
});

test("cached, unchecked and temporarily blocked statements have different actions", () => {
  const render = info => renderComponent(StatementStatus, { info, busy: false });
  assert.match(render({state:"unchecked"}), /不调用 AI/);
  assert.doesNotMatch(render({state:"cached"}), /<button/);
  const blocked = render({state:"unavailable",message:"HTTP 403",retryAt:Date.now()/1000 + 120});
  assert.match(blocked, /HTTP 403/);
  assert.match(blocked, /disabled/);
  assert.doesNotMatch(render({state:"unavailable",retryAt:1}), /disabled/);
  const alternate = render({state:"fallback",message:"HTTP 403",retryAt:Date.now()/1000 + 120});
  assert.match(alternate, /洛谷转载的英文题面/);
  assert.match(alternate, /重试官方题面/);
  assert.doesNotMatch(alternate, /官方题面已缓存/);
});

test("partial official text identifies missing diagrams and incomplete samples", () => {
  for (const state of ["fetched", "cached"]) {
    const html = renderComponent(StatementStatus, {
      info: {state, missingImage:true, incomplete:true}, busy:false,
    });
    assert.match(html, /未读取图片内容，样例提取不完整/);
    assert.doesNotMatch(html, /直接使用/);
  }
});

test("public sources follow server configuration and identify a cfdb snapshot", () => {
  const render = info => renderComponent(StatementStatus, { info, busy: false });
  assert.match(render({state:"unchecked",mirrors:["luogu","cfdb"]}), /Codeforces.*洛谷.*cfdb/);
  assert.doesNotMatch(render({state:"unchecked",mirrors:[]}), /洛谷|cfdb/);
  const html = render({state:"fallback",source:"cfdb",message:"HTTP 403"});
  assert.match(html, /cfdb 英文题面快照/);
  assert.match(html, /重试官方题面/);
  assert.doesNotMatch(html, /洛谷|官方题面已缓存/);
});

test("manual entry requires all three fields and escapes HTML", () => {
  const render = saved => renderComponent(ManualStatement, { saved, disabled:false, label:"DeepSeek" });
  assert.match(render("Only a description"), /disabled/);
  const complete = render("<script>test<\/script>\nInput\n1\nOutput\n2");
  assert.doesNotMatch(complete, /disabled|<script>/);
  assert.match(complete, /&lt;script&gt;/);
});
