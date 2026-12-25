import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { syncFixture } from "./test-sync.mjs";

const [url, port, dbPort] = process.argv.slice(2);
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(dbPort, /^\d+$/);
// Only modify the local_test fixture in the disposable cluster.
function fixtureSql(sql) {
  execFileSync(fileURLToPath(new URL("../tools/postgresql/bin/psql.exe", import.meta.url)), [
    "-X", "-w", "-q", "-h", "127.0.0.1", "-p", dbPort, "-U", "cf_guide", "-d", "postgres",
    "-v", "ON_ERROR_STOP=1", "-c", `DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM profiles WHERE id=1 AND handle='local_test') THEN
        RAISE EXCEPTION 'Expected local_test fixture';
      END IF;
    END $$; ${sql}`,
  ], { windowsHide: true });
}
function simulateAC(sid, problemQuery) {
  fixtureSql(`INSERT INTO submissions
    (cf_submission_id,profile_id,problem_id,submitted_at,programming_language,verdict)
    SELECT ${sid},1,(${problemQuery}),clock_timestamp(),'C++','OK'`);
}
const calls = [];
const pageCalls = [];
const mirrorCalls = [];
const snapshotCalls = [];
let blockB = false;
let luoguReady = false;
let renameDuringFetch = false;
const changeB = fields => fixtureSql(`UPDATE problems SET ${fields} WHERE contest_id=90001 AND problem_index='B'`);
let blocked = true;
let reply;
let finishReason = "stop";
let holdReply;
const sync = syncFixture();
const mock = createServer(async (req, res) => {
  if (req.url.startsWith("/api/")) return sync.respond(req, res);
  if (req.url.startsWith("/cfdb/")) {
    snapshotCalls.push(req.url);
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    const text = text => ({kind:"text", text});
    const heading = label => ({kind:"heading", children:[text(label)]});
    const section = (role, ...children) => ({kind:"section",attrs:{role},children});
    const sample = (role,label,value) => section(role,heading(label),{kind:"code_block",text:value});
    // Valid for B only. When A is requested both mirrors return the wrong problem.
    return res.end(JSON.stringify({schema:2, contentKind:"statement", sourceKind:"html", assets:[],
      diagnostics:[], problemCode:"90001B", contestId:"90001", index:"B", unrelated:"never-forward",
      sourceUrl:"https://codeforces.com/contest/90001/problem/B", document:{kind:"document",children:[
        {...heading("B. Unknown source"),attrs:{role:"title"}},
        section("body",text("Compare two values.")),
        section("input_specification",heading("Input"),text("n <= 10^5")),
        section("output_specification",heading("Output"),text("YES or NO")),
        section("samples",heading("Example"),section("sample",
          sample("sample_input","Input","1\n\n2\n"),sample("sample_output","Output","YES\n"))),
      ]}}));
  }
  if (req.url.startsWith("/problem/CF")) {
    mirrorCalls.push(req.url);
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    // Return C even when A was requested. A mismatched mirror must be ignored.
    const problem = { pid: "CF90001C", type: "CF", name: "Unsolved",
      vjudge: {id: "90001C", link: "https://codeforces.com/problemset/problem/90001/C"},
      content: {name: "Unsolved", locale: "en", description: "a &lt; b", formatI: "n <= 10^{5}", formatO: "YES"},
      samples: [["1\n2", "YES"]] };
    if (luoguReady && req.url === "/problem/CF90001B") {
      problem.pid = "CF90001B";
      problem.name = problem.content.name = "Unknown source";
      problem.vjudge = {id:"90001B", link:"https://codeforces.com/problemset/problem/90001/B"};
    }
    return res.end('<script id="lentille-context" type="application/json">' +
      JSON.stringify({data:{problem}, user:{name:"unrelated"}}) + '</script>');
  }
  if (req.url.startsWith("/problemset/problem/")) {
    pageCalls.push(req.url);
    if (renameDuringFetch && req.url.includes("/90001/B")) changeB("title='Renamed'");
    res.setHeader("content-type", "text/html; charset=utf-8");
    if ((req.url.includes("/90001/A") && blocked) || (req.url.includes("/90001/B") && blockB)) {
      res.writeHead(403);
      return res.end("<title>Just a moment...</title><script src='/cdn-cgi/challenge-platform/test'></script>");
    }
    const partial = req.url.includes("/90001/B");
    // While blocked C receives a valid-looking statement for a different title.
    const heading = req.url.includes("/90001/A") ? "A. First AC" : partial ? "B. Unknown source" :
      blocked ? "C. Wrong title" : "C. Unsolved";
    await delay(100);
    return res.end(`<script>const broken = "<div class='problem-statement'>";</script>
      <div class="problem-statement"><div class="header"><div class="title">${heading}</div></div>
      <div><p>Compare a<sub>i</sub> &lt; a<sub>j</sub>.</p></div>
      <div class="input-specification"><div class="section-title">Input</div>Two numbers</div>
      <div class="output-specification"><div class="section-title">Output</div>YES or NO</div>
      <div class="sample-tests">
      ${partial ? '<div class="input"><pre>orphan</pre></div>' : ""}
      <div class="input"><pre>1<br><br>2</pre></div>
      <div class="output"><pre>YES</pre></div>
      ${partial ? `<div class="input"><pre>${"9".repeat(80000)}</pre></div>
      <div class="output"><pre>do-not-pair</pre></div>
      <div class="input"><pre>2 1</pre></div><div class="output"><pre>NO</pre></div>` : ""}</div>
      <div class="note"><div class="section-title">Note</div><p>1 &lt; 2</p>
      ${partial ? '<img src="diagram.png">' : ""}</div></div>`);
  }
  res.setHeader("content-type", "application/json");
  const send = data => res.end(JSON.stringify(data));
  if (req.url === "/health") return send({ status: "ok" });
  if (req.url === "/models" || req.url === "/v1/models")
    return send({ data: [{ id: "deepseek-flash" }, { id: "qwen-feedback" }] });
  if (!["/chat/completions", "/v1/chat/completions"].includes(req.url)) {
    res.writeHead(404).end();
    return;
  }
  let raw = "";
  req.setEncoding("utf8");
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  const material = body.messages[1].content;
  calls.push({ model: body.model, system: body.messages[0].content, material, input: JSON.parse(material) });
  if (holdReply) await holdReply;
  send({ choices: [{ finish_reason: finishReason, message: { content: JSON.stringify(reply) } }] });
});

async function api(path, body, expected) {
  const res = await fetch(url + "/api/" + path, body && {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json();
  assert.ok(expected ? res.status === expected : res.ok, path + " " + JSON.stringify(data));
  return data;
}
const decision = {
  status: "diagnosis", summary: "首版在判定成立时排除了仍可能为答案的中点，通过版保留了中点。",
  practice: "用恰好等于前缀和的编号手算每轮左右端点。", question: "",
  topic: "binary search", issueKey: "boundary_update", skillKey: "binary_search_boundary_update",
  skillReason: "中点仍是候选答案。", skillEvidenceRefs: ["AC1", "C1"],
  skills: ["二分查找"], evidenceRefs: ["R1", "C1", "AC1"],
};
async function finishedReview(id, position, data) {
  for (let i = 0; i < 100 && ["queued","running"].includes(data.state); i++) {
    await delay(80);
    data = await api("review?id=" + id + "&position=" + position);
  }
  return data;
}
async function review(position, changes, expected = "diagnosis", answer, id = "1", text = "", attempt) {
  reply = { ...decision, ...changes };
  const count = calls.length;
  let data = await api("review", { id, position, ...(answer ?
    { action: "answer", text: answer, answerStatement: text, expected: { statement: "" } } :
    { action: "analyze", reflection: "我不清楚什么时候保留中点", text, expected: { attempt } }) });
  data = await finishedReview(id, position, data);
  assert.equal(calls.length, count + 1, JSON.stringify(data.result));
  assert.equal(data.state, expected, JSON.stringify(data.result));
  return data;
}
async function checkQueuedMaterials() {
  // Three sessions share the editor for 90001A, but each request owns its input.
  fixtureSql(`INSERT INTO practice_sessions(id,profile_id,period_start,target_rating,recommended_at,ended_at)
    OVERRIDING SYSTEM VALUE SELECT n,1,current_date,1200,now()-interval '2 hours',now()-interval '1 hour'
    FROM generate_series(901,902) n;
    INSERT INTO practice_items(session_id,position,problem_id,recommended_rating,recommended_tags)
    SELECT n,2,problem_id,recommended_rating,recommended_tags FROM practice_items
    CROSS JOIN generate_series(901,902) n WHERE session_id=1 AND position=2`);
  const original = "相等时也算满足条件。";
  const latest = "输入允许重复的元素。";
  const question = await review(2, {status:"question", question:"相等时怎么处理？"},
    "question", undefined, "901", original);
  const jobs = [
    {id:"901", action:"answer", text:"保留中点", expected:{statement:original}},
    {id:"1", action:"analyze", text:"", reflection:"重新检查边界"},
    {id:"902", action:"analyze", text:latest, reflection:"重复元素容易漏掉"},
  ];
  const count = calls.length;
  reply = {...decision, status:"insufficient"};
  let release;
  holdReply = new Promise(resolve => { release = resolve; });
  try {
    await api("review", {id:"1", position:4, action:"analyze", text:""});
    for (let i=0; i<100 && calls.length === count; ++i) await delay(50);
    assert.equal(calls.length, count + 1);
    await api("practice/action", {id:"1", position:4, action:"reflection", reflection:"正在执行"}, 409);
    for (const job of jobs) {
      const queued = await api("review", {...job, position:2});
      assert.equal(queued.state, "queued");
    }
    await api("practice/action", {id:"901", position:2, action:"reflection", reflection:"覆盖回答"}, 409);
    assert.equal((await api("review?id=901&position=2")).statement, latest);
    assert.equal(calls.length, count + 1);
  } finally {
    release();
    holdReply = undefined;
  }
  for (const [index, job] of jobs.entries()) {
    const done = await finishedReview(job.id, 2, await api("review?id=" + job.id + "&position=2"));
    assert.equal(done.state, "insufficient", JSON.stringify(done.result));
    assert.equal(done.statement, latest);
    const report = calls[count + 1 + index].input.userReport;
    assert.equal(report.knownStatement, job.action === "answer" ? original : job.text);
    assert.equal(report.reflection, job.reflection ?? question.reflection);
    if (job.action === "answer") assert.equal(report.answers[0].answer, job.text);
    assert.deepEqual(done.perception.userReport, report);
  }
  assert.equal(calls.length, count + 1 + jobs.length);
  await api("practice/action", {id:"901", position:2, action:"reflection", reflection:"结束后可修改"});
  console.log("Queued review materials and concurrent edit checks passed.");
}
async function hint(key, manual, position = 2) {
  const run = await api("assist", { id: "1", position, level: 1, role: "hint", key, manual });
  for (let i = 0; i < 100; ++i) {
    await delay(80);
    const state = await api("assist?id=1&position=" + position);
    const item = state.runs.find(r => r.id === run.id);
    if (item && !["queued","running"].includes(item.state)) return { ...item, saved: state.savedStatement };
  }
  assert.fail("Hint did not finish");
}
await new Promise(resolve => mock.listen(+port, "127.0.0.1", resolve));
try {
  const coverage = await api("coverage");
  assert.deepEqual(new Set(coverage.topics.map(t => t.name)), new Set(["binary search", "math", "dp"]));
  const firstItem = (await api("practice?id=1")).items[0];
  assert.deepEqual([firstItem.attempts, firstItem.settled, firstItem.pending], [2, 2, 0]);
  const initialReview = await api("review?id=1&position=1");
  assert.deepEqual(initialReview.currentSubmissions, [
    { id: "5001", verdict: "WRONG_ANSWER", hasSource: true },
    { id: "5002", verdict: "OK", hasSource: true },
  ]);
  assert.equal(initialReview.state, "idle");
  const sourceOf = (position, submission, expected) =>
    api(`review/source?id=1&position=${position}&submission=${submission}`, undefined, expected);
  await sourceOf(1, 5001, 404);
  assert.equal(coverage.topics.find(t => t.name === "binary search").distance, 0);
  await api("review-model", { action: "bind", key: "local-test-only" });
  const check = position => api("statement", { id: "1", position });
  const training = run => api("training?run=" + run);
  const activity = async () => {
    const {reviewRevision,pendingReviews} = await api("dashboard?history=0&coverage=0");
    assert.match(reviewRevision,/^\d+$/);
    return {revision:BigInt(reviewRevision),pending:pendingReviews};
  };
  const initialActivity = await activity();
  assert.equal(initialActivity.pending,0);
  assert.deepEqual(await activity(),initialActivity);
  assert.deepEqual(await api("training"), {cases:[], detail:null, refreshAt:null});
  await api("training?run=invalid", undefined, 400);
  await api("statement", { id: "1", position: 2, url: "https://invalid.example" }, 400);
  assert.equal((await check(1)).state, "cached");
  assert.equal((await api("review?id=1&position=2")).statementInfo.state, "unchecked");
  assert.equal(pageCalls.length, 0);
  const [denied, same] = await Promise.all([check(2), check(2)]);
  assert.equal(denied.http, 403);
  assert.equal(denied.code, "challenge");
  assert.equal(denied.state, "unavailable");
  assert.match(denied.message, /洛谷的题面未通过校验/);
  assert.match(denied.message, /cfdb 快照的题面未通过校验/);
  assert.doesNotMatch(JSON.stringify(denied), /never-forward|unrelated/);
  assert.equal(same.code, denied.code);
  assert.equal((await check(2)).cooling, true);
  assert.equal(pageCalls.length, 1);
  const partial = await check(3);
  assert.deepEqual(partial, {state: "fetched", missingImage: true, incomplete: true});
  assert.deepEqual(await check(3), {...partial, state: "cached"});
  assert.equal((await check(4)).code, "parse");
  assert.equal((await check(4)).state, "fallback");
  assert.deepEqual(mirrorCalls, ["/problem/CF90001A", "/problem/CF90001C"]);
  assert.deepEqual(snapshotCalls, ["/cfdb/90001A"]);
  assert.equal(pageCalls.length, 3);
  assert.equal(calls.length, 0);
  const manualText = "Strict inequality\nInput\nTwo numbers\nOutput\nYES or NO";
  const supplement = await review(2, { evidenceRefs: ["R1"], skillEvidenceRefs: ["R1"],
    topic: "", skillKey: "", issueKey: "none" }, "diagnosis", undefined, "1", manualText, null);
  // A second tab can still have an idle screen after the first analysis has completed.
  const staleRequest = { id: "1", position: 2, action: "analyze", text: manualText,
    reflection: supplement.reflection, expected: { attempt: null } };
  await api("review", staleRequest, 409);
  assert.equal((await api("review?id=1&position=2")).attempt, supplement.attempt);
  assert.equal(calls.length, 1);
  assert.equal(supplement.perception.statementInfo.code, "challenge");
  assert.equal(calls.at(-1).input.truth.statement, null);
  assert.equal(calls.at(-1).input.statementInfo, undefined);
  assert.equal(calls.at(-1).input.userReport.knownStatement, manualText);
  const failedHint = await hint("statement_hint_1");
  assert.equal(failedHint.state, "failed");
  assert.match(failedHint.error, /403/);
  assert.equal(failedHint.saved, manualText);
  assert.equal(calls.length, 1);
  reply = { missing: "", hint: "注意比较符号。", question: "相等时会怎样？" };
  const supplied = { description: "Strict inequality", input: "Two numbers", output: "YES or NO", examples: [] };
  const manualHint = await hint("statement_hint_2", supplied);
  assert.equal(manualHint.state, "done", manualHint.error);
  assert.equal(manualHint.source, "manual");
  assert.deepEqual(calls.at(-1).input, { statement: supplied });
  const mirrorHint = await hint("mirror_hint_1", undefined, 4);
  assert.equal(mirrorHint.source, "luogu");
  assert.equal(mirrorHint.state, "done", mirrorHint.error);
  assert.equal(calls.at(-1).input.statement.input, "n <= 10^{5}");
  const alternate = await review(4, {status:"insufficient"}, "insufficient");
  assert.equal(alternate.perception.statementInfo.state, "fallback");
  assert.equal(calls.at(-1).input.truth.statement.source, "luogu");
  assert.equal(calls.at(-1).input.truth.statement.description, "a < b");
  assert.doesNotMatch(calls.at(-1).material, /unrelated/);
  fixtureSql("UPDATE problems SET tags=ARRAY['math','communication'] WHERE contest_id=90001 AND problem_index='C'");
  assert.equal((await check(4)).state, "unavailable");
  fixtureSql("UPDATE problems SET tags=ARRAY['math'] WHERE contest_id=90001 AND problem_index='C'");
  assert.equal((await check(4)).state, "fallback");
  assert.equal(mirrorCalls.length, 2);
  assert.equal(pageCalls.length, 3);
  blocked = false;
  fixtureSql(`UPDATE problem_statement_failures SET retry_after=now()-interval '1 second'
              WHERE reason IN ('challenge','parse')`);
  assert.equal((await check(2)).state, "fetched");
  const recovered = await api("review?id=1&position=2");
  assert.equal(recovered.statementInfo.state, "cached");
  assert.equal(recovered.perception.statementInfo.code, "challenge");
  assert.equal(recovered.statement, manualText);
  assert.equal(pageCalls.length, 4);
  assert.equal(calls.length, 4);
  reply = { missing: "", hint: "注意比较符号。", question: "相等时会怎样？" };
  const officialHint = await hint("statement_hint_3");
  assert.equal(officialHint.state, "done", officialHint.error);
  assert.equal(calls.at(-1).input.statement.note, "1 < 2");
  assert.equal(pageCalls.length, 4);
  const hintBase = {id: "1", position: 2, level: 1, role: "hint", expectedModel: "deepseek-flash"};
  const assistAt = async level => (await api("assist?id=1&position=2")).runs.find(r => r.level === level);
  const beforeAssist = calls.length;
  // The first tab has finished. A stale second tab must not create a new paid request.
  await api("assist", {...hintBase, key:"stale_hint_1", expectedRun:null}, 409);
  await api("assist", {...hintBase, key:"stale_hint_2", expectedRun:manualHint.id}, 409);
  const replay = await api("assist", {...hintBase, key:"statement_hint_3", expectedRun:manualHint.id});
  assert.equal(replay.id, officialHint.id);
  await api("assist", {...hintBase, key:"statement_hint_3", level:2}, 409);
  await api("assist", {...hintBase, key:"invalid_expected", expectedRun:1}, 400);
  assert.equal(calls.length, beforeAssist);
  let releaseHint;
  holdReply = new Promise(resolve => { releaseHint = resolve; });
  try {
    const sent = await api("assist", {...hintBase, key:"hold_hint_2", level:2, expectedRun:null});
    for (let i=0; i<80 && calls.length === beforeAssist; ++i) await delay(50);
    assert.equal(calls.length, beforeAssist + 1);
    const live = await assistAt(2);
    assert.equal(live.cloudStarted, true);
    assert.equal(live.canCancel, false);
    await api("assist/cancel", {id:"1", position:2, run:sent.id}, 409);
    const rerun = {...hintBase, key:"replacement_hint", expectedRun:officialHint.id};
    const queued = await api("assist", rerun);
    assert.equal((await assistAt(1)).canCancel, true);
    await api("assist", {...rerun, key:"parallel_hint", expectedRun:queued.id}, 409);
    await api("assist/cancel", {id:"1", position:3, run:queued.id}, 409);
    const cancel = {id:"1", position:2, run:queued.id};
    const stoppedHint = (await api("assist/cancel", cancel)).runs.find(r => r.level === 1);
    assert.equal(stoppedHint.state, "cancelled");
    assert.equal(stoppedHint.canCancel, false);
    assert.equal(stoppedHint.stale, true);
    assert.deepEqual(stoppedHint.result, officialHint.result);
    assert.equal((await api("assist", rerun)).id, queued.id);
    const replacement = await api("assist", {...rerun, key:"second_replacement", expectedRun:queued.id});
    await api("assist/cancel", cancel, 409);
    assert.equal((await assistAt(1)).id, replacement.id);
    await api("assist", {...hintBase, key:"queued_solution", role:"solver", level:0, expectedRun:null});
    await api("review-model", {action:"unbind"});
    assert.equal((await assistAt(0)).state, "cancelled");
    assert.equal((await assistAt(1)).state, "cancelled");
    assert.equal((await assistAt(2)).state, "running");
    await api("assist", {...hintBase, key:"obsolete_model", level:3, expectedRun:null}, 409);
  } finally {
    releaseHint();
    holdReply = undefined;
  }
  for (let i=0; i<80 && (await assistAt(2)).state === "running"; ++i) await delay(50);
  assert.equal((await assistAt(2)).state, "done");
  await api("review-model", {action:"bind", key:"local-test-only"});
  assert.equal(calls.length, beforeAssist + 1);
  console.log("Assist replay, stale tabs, cancellation, replacement and model switching checks passed.");
  assert.equal((await check(4)).state, "fetched");
  const restoredPage = await api("review?id=1&position=4");
  assert.equal(restoredPage.statementInfo.state, "cached");
  assert.equal(restoredPage.perception.truth.statement.source, "luogu");
  assert.equal(mirrorCalls.length, 2);
  console.log("Statement checks, challenge handling, manual hint and recovery passed.");
  fixtureSql("DELETE FROM problem_statement_cache WHERE problem_id=(SELECT id FROM problems WHERE contest_id=90001 AND problem_index='B')");
  const inspectB = async () => (await api("review?id=1&position=3")).statementInfo;
  const checkConcurrentRename = async () => {
    renameDuringFetch = true;
    try {
      const conflict = await api("statement", {id:"1", position:3}, 409);
      assert.match(conflict.error, /题库信息已更新/);
      assert.equal((await inspectB()).state, "unchecked");
    } finally {
      renameDuringFetch = false;
      changeB("title='Unknown source'");
    }
  };
  await checkConcurrentRename();
  assert.equal((await inspectB()).state, "unchecked");
  blockB = true;
  const beforeSnapshot = calls.length;
  const [snapshot, sameSnapshot] = await Promise.all([check(3),check(3)]);
  assert.equal(snapshot.state, "fallback");
  assert.equal(snapshot.code, "challenge");
  assert.equal(snapshot.source, "cfdb");
  assert.match(snapshot.message, /洛谷的题面未通过校验/);
  assert.doesNotMatch(snapshot.message, /cfdb|never-forward/);
  assert.equal(sameSnapshot.source, "cfdb");
  assert.equal(mirrorCalls.at(-1), "/problem/CF90001B");
  assert.equal(calls.length, beforeSnapshot);
  reply = {missing:"",hint:"注意大小关系。",question:"比较结果相等时输出什么？"};
  const archivedHint = await hint("snapshot_hint_1", undefined, 3);
  assert.equal(archivedHint.state, "done", archivedHint.error);
  assert.equal(archivedHint.source, "cfdb");
  assert.equal(calls.at(-1).input.statement.input, "n <= 10^5");
  const archivedReview = await review(3, {status:"insufficient"}, "insufficient");
  assert.equal(archivedReview.perception.truth.statement.source, "cfdb");
  assert.deepEqual(calls.at(-1).input.truth.statement.examples, [{input:"1\n\n2",output:"YES"}]);
  assert.doesNotMatch(calls.at(-1).material, /never-forward/);
  assert.deepEqual(snapshotCalls, ["/cfdb/90001A","/cfdb/90001B"]);
  const expireB = () => fixtureSql(`UPDATE problem_statement_failures SET retry_after=now()-interval '1 second'
    WHERE problem_id=(SELECT id FROM problems WHERE contest_id=90001 AND problem_index='B')`);
  changeB("title='Renamed'");
  assert.equal((await inspectB()).state, "unchecked");
  changeB("title='Unknown source', tags=ARRAY['interactive']");
  assert.equal((await check(3)).state, "unavailable");
  changeB("tags=ARRAY['math']");
  assert.equal((await inspectB()).source, "cfdb");
  const beforeRetry = mirrorCalls.length;
  expireB();
  assert.equal((await check(3)).source, "cfdb");
  assert.equal(mirrorCalls.length, beforeRetry + 1);
  luoguReady = true;
  expireB();
  await checkConcurrentRename();
  assert.equal((await inspectB()).source, "cfdb");
  const upgraded = await check(3);
  assert.equal(upgraded.source, "luogu");
  assert.doesNotMatch(upgraded.message, /洛谷|cfdb/);
  assert.equal(mirrorCalls.length, beforeRetry + 3);
  assert.equal(snapshotCalls.length, 2);
  blockB = false;
  expireB();
  assert.equal((await check(3)).state, "fetched");
  changeB("title='Renamed'");
  assert.equal((await inspectB()).state, "unchecked");
  changeB("title='Unknown source'");
  const afterSnapshot = await api("review?id=1&position=3");
  assert.equal(afterSnapshot.statementInfo.state, "cached");
  assert.equal(afterSnapshot.perception.truth.statement.source, "cfdb");
  console.log("Catalog renames, shared cache and cfdb to Luogu to official recovery passed.");
  const refs = ["R1", "C1", "C2", "C3", "AC1", "AC2"];
  const invalid = await review(1, { evidenceRefs: [...refs, "C999"] }, "failed");
  assert.equal(invalid.focus, null);
  assert.match(invalid.result.summary, /不存在的证据编号/);
  assert.match((await review(1, { evidenceRefs: [] }, "failed")).result.summary, /没有引用/);
  assert.match((await review(1, { evidenceRefs: "R1" }, "failed")).result.summary, /编号列表/);
  assert.match((await review(1, { status: "unknown" }, "failed")).result.summary, /复盘状态/);
  const unknownSkill = await review(1, { skillKey: "unknown" }, "failed");
  assert.match(unknownSkill.result.summary, /考点/);
  assert.equal(unknownSkill.focus, null);
  await review(1, { skillEvidenceRefs: ["C999"] }, "failed");
  await review(1, { issueKey: "not-a-category" }, "failed");
  await review(1, { summary: "invalid\u0000text" }, "failed");
  const first = await review(1, { evidenceRefs: refs, skillEvidenceRefs: ["C1", "C2", "C3", "AC2"] });
  assert.equal(first.result.evidence.length, 6);
  const { model, input } = calls.at(-1);
  assert.equal(model, "deepseek-flash");
  assert.ok(input.truth.statement.description.endsWith("END OF STATEMENT"));
  assert.ok(input.truth.skillOptions.length > 50);
  assert.equal(input.userReport.reflection, "我不清楚什么时候保留中点");
  assert.ok(calls.at(-1).material.includes(input.userReport.reflection));
  const s = input.truth.submissions;
  assert.equal(s.firstSubmissionSource.source, "if (ok) r = mid - 1;");
  assert.equal(s.firstAcceptedSource.source, "if (ok) r = mid;\nelse l = mid + 1;");
  assert.equal(s.adjacentDiffs.length, 1);
  assert.deepEqual(first.result.evidence.filter(e => e.side).map(e => [e.submissionId,e.line]),
    [["5001",1],["5002",1],["5002",2]]);
  assert.equal(s.sourceSnapshot.citations[0].ref, "S1");
  assert.equal(s.sourceSnapshot.submissionId, "5001");
  assert.deepEqual(s.timeline.map(t => t.id), ["5001", "5002"]);
  assert.ok(!JSON.stringify(input).includes("LATER SUBMISSION"));
  assert.equal(first.perception.truth.submissions.firstAcceptedSource, undefined);
  assert.equal((await sourceOf(1, 5001)).source, s.firstSubmissionSource.source);
  assert.equal((await sourceOf(1, 5002)).source, s.firstAcceptedSource.source);
  await sourceOf(1, 5003, 404);
  await sourceOf(2, 5001, 404);
  assert.equal(first.result.summary, decision.summary);
  assert.equal(first.result.practice, decision.practice);
  assert.equal(first.result.evidence.find(e => e.ref === "AC1").submissionId, "5002");
  assert.equal(first.focus.source, "automatic");
  const baseline = await training(first.focus.run);
  assert.equal(baseline.detail.run, first.focus.run);
  assert.equal(baseline.detail.timelineComplete, true);
  assert.equal(baseline.detail.attempts, 2);
  assert.equal(baseline.detail.accepted, true);
  assert.equal(baseline.detail.summary, decision.summary);
  assert.equal(baseline.detail.exercises.length, 0);
  assert.ok(baseline.detail.evidence.some(e => e.ref === "AC1" && e.submissionId === "5002"));
  assert.ok(baseline.detail.evidence.some(e => e.source === "reflection" && e.text === input.userReport.reflection));
  assert.doesNotMatch(JSON.stringify(baseline), /if \(ok\)|END OF STATEMENT|source_bytes|private metadata/);
  assert.equal(first.focus.options, undefined);
  assert.equal(first.history[0].preview.contest, 706);
  assert.equal(first.history[0].preview.commonMistake, "fixture-706");
  const variants = input.variantOptions;
  assert.equal(variants.length, 4);
  assert.ok(variants.every(v => !v.problemId && v.skillKey === decision.skillKey && v.rationale));
  assert.ok(calls.at(-1).system.includes("variantOptions"));
  const preferred = variants.find(v => v.requirement.includes("空前缀"));
  const detail = { reason: "同样要判断相等时能否排除中点。", task: "用重复值和空前缀各手算一次左右端点。" };
  const variant = { ...detail, ref: preferred.ref, problemId: -1 };
  const stale = await review(1, {
    variant: { ref: variants.find(v => v.rationale.includes("台阶")).ref, reason: "核对相等时的端点。", task: "检查台阶高度相等的情况。" },
    alternateVariant: variant, ignoredField: "must be discarded",
  });
  assert.equal(stale.result.ignoredField, undefined);
  const obsolete = await training(first.focus.run);
  assert.equal(obsolete.detail, null);
  assert.ok(obsolete.cases.some(c => c.run === stale.focus.run));
  assert.equal(stale.history[0].preview.contest, 1742);
  simulateAC(6001, "SELECT id FROM problems WHERE contest_id=1742 AND problem_index='E'");
  const refreshed = (await api("review?id=1&position=1")).history[0].preview;
  assert.equal(refreshed.contest, 600);
  assert.equal(refreshed.commonMistake, "fixture-600");
  assert.deepEqual(refreshed.variant, detail);
  const duplicate = await review(1, { variant, alternateVariant: variant });
  assert.equal(duplicate.result.alternateVariant, undefined);
  for (const bad of [{ ...variant, ref: "V999" }, { ...variant, task: [] }, { ...variant, task: "return 0;" }]) {
    const fallback = await review(1, { variant: bad });
    assert.equal(fallback.result.variant, undefined);
    assert.equal(fallback.history[0].preview.contest, 706);
  }
  const mismatch = await review(1, { skillKey: "binary_search_first_true", variant });
  assert.equal(mismatch.result.variant, undefined);
  const ranked = await review(1, { variant });
  const preview = ranked.history.find(h => String(h.runId) === ranked.focus.run).preview;
  assert.equal(preview.contest, 600);
  assert.equal(preview.next, true);
  assert.deepEqual(preview.variant, detail);
  const focus = { id: "1", position: 1, run: ranked.focus.run, revision: ranked.focus.revision };
  // Keep the provider request open during group creation. A failed reanalysis
  // must restore the old plan, without having assigned it while in flight.
  let release;
  holdReply = new Promise(resolve => { release = resolve; });
  const retry = review(1, { skillKey: "invalid" }, "failed");
  try {
    let current;
    for (let i = 0; i < 50; i++) {
      await delay(50);
      current = await api("review?id=1&position=1");
      if (current.state === "running") break;
    }
    assert.equal(current.state, "running");
    const runningActivity = await activity();
    assert.equal(runningActivity.pending,1);
    assert.ok(runningActivity.revision > initialActivity.revision);
    assert.equal(current.history[0].schedule, "reviewing");
    assert.equal(current.history[0].preview, undefined);
    const waiting = await api("practice", {});
    assert.ok(waiting.items.every(item => item.contest === 90002));
    assert.equal(waiting.recommendation.origin, undefined);
    await api("practice/action", { id: waiting.id, action: "end" });
  } finally {
    release();
    holdReply = undefined;
  }
  const restored = await retry;
  assert.equal((await activity()).pending,0);
  assert.equal(restored.focus.run, ranked.focus.run);
  assert.equal(restored.previousDiagnosis.summary, decision.summary);
  assert.deepEqual(restored.perceptionModel, ranked.model);
  assert.equal(restored.history[0].preview.contest, 600);
  await api("review/focus", { ...focus, dismiss: false, topic: "math", skill: "" }, 400);
  assert.equal((await api("records?type=reviews&status=followup&page=1")).entries.length, 1);
  const beforeGroup = calls.length;
  const group = await api("practice", {});
  assert.equal(group.items[0].contest, 600);
  assert.equal(group.items[0].focusSkill, decision.skillKey);
  assert.deepEqual(group.recommendation.origin, { contest: 474, index: "B", practice: decision.practice, variant: detail });
  const assigned = (await training(ranked.focus.run)).detail.exercises;
  assert.equal(assigned.length, 1);
  assert.equal(assigned[0].task, detail.task);
  assert.equal(assigned[0].matched, true);
  assert.equal(assigned[0].contest, 600);
  assert.equal(assigned[0].prior, false);
  // Check legacy data without changing the scenario for the recommendation tests.
  fixtureSql(`BEGIN;
    INSERT INTO submissions(cf_submission_id,profile_id,cf_contest_id,cf_problem_index,submitted_at,programming_language,verdict)
    VALUES (5998,1,600,'B',now()-interval '1 day','C++','WRONG_ANSWER');
    UPDATE practice_review_runs SET decision=jsonb_set(decision,'{evidence}','null'),
        perception=jsonb_set(perception,'{truth,submissions,timeline}','{}') WHERE id=${ranked.focus.run};
    DO $$ DECLARE detail jsonb;
    BEGIN
      detail := training_progress(${ranked.focus.run})->'detail';
      IF (detail @> '{"evidence":[],"timelineComplete":false,"attempts":0,"accepted":false,"exercises":[{"prior":true}]}') IS NOT TRUE THEN
        RAISE EXCEPTION 'Invalid snapshot or prior attempt detection';
      END IF;
      FOR detail IN SELECT value FROM jsonb_array_elements(
        '[[{"id":"5002","verdict":"OK"}],[{"id":"5002","verdict":"WRONG_ANSWER"},{"id":"5002","verdict":"OK"}]]'
      ) LOOP
        UPDATE practice_review_runs SET perception=jsonb_set(perception,'{truth,submissions,timeline}',detail)
          WHERE id=${ranked.focus.run};
        IF (training_progress(${ranked.focus.run})->'detail' @>
            '{"timelineComplete":false,"attempts":0,"accepted":false}') IS NOT TRUE THEN
          RAISE EXCEPTION 'Partial or duplicate timeline was counted as a baseline';
        END IF;
      END LOOP;
    END $$; ROLLBACK;`);
  assert.ok(group.items.slice(1).every(item => item.contest === 90002));
  assert.equal(calls.length, beforeGroup);
  const step = (action, position, expected) => api("practice/action", { id: group.id, action, position }, expected);
  const running = state => state.items.filter(i => i.running).map(i => i.position);
  assert.deepEqual(running(await step("start", 2)), [2]);
  assert.deepEqual(running(await step("start", 3)), [3]);
  assert.deepEqual(running(await step("pause", 3)), []);
  assert.deepEqual(running(await step("start", 2)), [2]);
  await api("practice/action", { id: group.id, action: "skip", position: 2, expectLast: true }, 409);
  assert.deepEqual(running(await api("practice?id=" + group.id)), [2]);
  assert.deepEqual(running(await step("skip", 2)), []);
  await step("start", 2, 409);
  assert.equal((await step("undoSkip", 2)).items[1].skipped, false);
  await api("practice/action", { id: group.id, action: "skip", position: 1 });
  await api("practice/action", { id: group.id, action: "end" });
  const afterSkip = (await api("review?id=1&position=1")).history.find(h => String(h.runId) === focus.run);
  assert.equal(afterSkip.preview.contest, 706);
  assert.equal(afterSkip.preview.variant, undefined);
  assert.equal(afterSkip.preview.feedback.aim, 1200);
  const beforeDismiss = await activity();
  const stopped = await api("review/focus", { ...focus, dismiss: true });
  assert.ok((await activity()).revision > beforeDismiss.revision);
  assert.equal(stopped.focus.state, "dismissed");
  assert.equal(stopped.focus.assigned, true);
  await api("review", { id:"1", position:1, action:"analyze", reflection:stopped.reflection, text:stopped.statement,
    expected:{attempt:stopped.attempt, focus:{run:focus.run, revision:focus.revision}} }, 409);
  await api("review/focus", { ...focus, dismiss: true }, 409);
  assert.equal((await api("records?type=reviews&status=followup&page=1")).entries.length, 0);
  // Re-diagnose the skipped 1300 exercise while the group target has risen.
  // Only its own skill inherits the ceiling. Other skills still use the group window.
  fixtureSql(`UPDATE profiles SET rating=1500 WHERE id=1;
    INSERT INTO problems(contest_id,problem_index,title,rating,tags)
      VALUES (95000,'A','Harder option',1500,ARRAY['binary search']);
    INSERT INTO problem_skills(contest_id,problem_index,skill_key,rationale)
      VALUES (95000,'A','binary_search_boundary_update','too hard for retry'),
             (95000,'A','binary_search_first_true','normal range')`);
  const followup = await review(1, { evidenceRefs: ["R1"], skillEvidenceRefs: ["R1"] },
                                "diagnosis", undefined, group.id);
  const rechecked = calls.at(-1).input.variantOptions;
  assert.ok(rechecked.some(v => v.skillKey === decision.skillKey && v.mistake === "fixture-706"));
  assert.ok(!rechecked.some(v => v.rationale === "too hard for retry"));
  assert.ok(rechecked.some(v => v.rationale === "normal range"));
  fixtureSql("UPDATE profiles SET rating=1200 WHERE id=1; UPDATE problems SET in_catalog=false WHERE contest_id=95000");
  const assignment = calls.at(-1).input.practiceContext.assignment;
  assert.equal(assignment.originPractice, decision.practice);
  assert.equal(assignment.task, detail.task);
  assert.equal(assignment.outcome, "skipped");
  assert.equal(assignment.assignedAt, Math.floor(group.start));
  assert.equal(assignment.reassignedAt, undefined);
  assert.match(calls.at(-1).system, /assignedAt.*reassignedAt/);
  assert.ok(rechecked.every(v => !v.requirement?.includes("空前缀")));
  const next = followup.history.find(h => String(h.runId) === followup.focus.run).preview;
  assert.equal(next.contest, 706);
  assert.equal(next.feedback.aim, 1200);
  const second = await api("practice", {});
  assert.equal(second.items[0].contest, next.contest);
  assert.equal(second.recommendation.origin.contest, 600);
  assert.equal(second.recommendation.origin.variant, undefined);
  assert.equal(second.recommendation.feedback.aim, 1200);
  console.log("Cloud variant ranking, assignment, feedback and next group checks passed.");
  const activeRound = async () => (await api("review?id=" + group.id + "&position=1"))
    .history.find(h => String(h.runId) === followup.focus.run);
  const finish = id => api("practice/action", { id, action: "end" });
  const acceptFirst = sid => simulateAC(sid, `SELECT problem_id FROM practice_items i JOIN practice_sessions s
    ON s.id=i.session_id WHERE s.profile_id=1 AND s.ended_at IS NULL AND i.position=1`);
  const unrelated = await review(4, {topic: "geometry", issueKey: "other", skillKey: "",
    skillReason: "", skillEvidenceRefs: [], evidenceRefs: ["R1"]});
  const beforeSpacing = calls.length;
  acceptFirst(6002);
  await finish(second.id);
  const waitingRound = await activeRound();
  assert.equal(waitingRound.schedule, "spacing");
  const sibling = await api("review?id=1&position=4");
  assert.ok(sibling.history.some(entry => entry.schedule === "ready"));
  assert.ok(!sibling.history.some(entry => entry.schedule === "spacing"));
  assert.equal(sibling.queueReviewAfter, waitingRound.reviewAfter);
  assert.equal(sibling.queueRefreshAt, waitingRound.reviewAfter);
  assert.equal((await training(followup.focus.run)).refreshAt, waitingRound.reviewAfter);
  fixtureSql(`BEGIN;
    -- A ready diagnosis should expire even without a write to the review queue.
    UPDATE practice_review_runs SET completed_at=CURRENT_TIMESTAMP-INTERVAL '14 days',focus_updated_at=NULL
      WHERE id=${unrelated.focus.run};
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM diagnostic_follow_ups WHERE run_id=${unrelated.focus.run}
                     AND schedule='expired' AND next_schedule_change IS NULL) THEN
        RAISE EXCEPTION 'Diagnosis still active at the expiration boundary';
      END IF;
    END $$; ROLLBACK;`);
  await api("review/focus", { id:"1",position:4,run:unrelated.focus.run,
    revision:unrelated.focus.revision,dismiss:true });
  const gap = await api("practice", {});
  assert.ok(gap.items.every(item => item.contest !== 1878 && item.contest !== 1850));
  acceptFirst(6003);
  await finish(gap.id);
  fixtureSql(`INSERT INTO submissions(cf_submission_id,profile_id,cf_contest_id,cf_problem_index,submitted_at,programming_language,verdict)
    SELECT 5999,1,706,'B',submitted_at,'C++','TESTING' FROM submissions WHERE cf_submission_id=6002`);
  const provisional = await activeRound();
  assert.equal(provisional.roundAccepted, 1);
  assert.equal(provisional.preview.feedback.pending, 1);
  assert.equal(provisional.preview.feedback.attempts, 1);
  assert.equal(provisional.preview.feedback.aim, 1200);
  const pendingFeedback = (await api("analytics")).followUps.find(f => f.id === second.id && f.position === 1);
  assert.equal(pendingFeedback.pending, 1);
  assert.equal(pendingFeedback.run, followup.focus.run);
  assert.equal(pendingFeedback.state, "accepted");
  assert.equal((await training(followup.focus.run)).detail.exercises.find(e => e.id === second.id).pending, 1);
  fixtureSql("UPDATE submissions SET verdict='SKIPPED' WHERE cf_submission_id=5999");
  const spaced = await activeRound();
  assert.equal(spaced.schedule, "ready");
  assert.equal(spaced.preview.feedback.pending, 0);
  assert.equal(spaced.preview.feedback.aim, 1300);
  assert.equal(spaced.preview.contest, 1878);
  const finalGroup = await api("practice", {});
  assert.equal(finalGroup.items[0].contest, spaced.preview.contest);
  acceptFirst(6004);
  const complete = await activeRound();
  assert.equal(complete.roundAccepted, 2);
  assert.equal(complete.schedule, "complete");
  const finishedTraining = await training(followup.focus.run);
  assert.equal(finishedTraining.cases.find(c => c.run === followup.focus.run).schedule, "complete");
  assert.equal(finishedTraining.detail.exercises.filter(e => e.matched && e.outcome === "accepted").length, 2);
  assert.ok(finishedTraining.detail.exercises.every(e => e.id !== group.id && e.pending === 0));
  assert.equal((await training(ranked.focus.run)).detail.exercises[0].outcome, "skipped");
  // Review a particular earlier exercise, not the newest one for its diagnosis.
  const originOfSecond = (await api("review?id=" + second.id + "&position=1")).history.find(h => h.origin);
  assert.equal(String(originOfSecond.runId), followup.focus.run);
  assert.equal(originOfSecond.variantContest, 706);
  assert.equal(originOfSecond.variantStatus, "accepted");
  fixtureSql(`BEGIN;
    UPDATE practice_sessions SET recommended_at=now()-interval '10 minutes', ended_at=now()-interval '5 minutes'
      WHERE id=${second.id};
    INSERT INTO practice_sessions(id,profile_id,period_start,target_rating,recommended_at,ended_at)
      OVERRIDING SYSTEM VALUE VALUES(990001,1,current_date,1200,now()-interval '2 seconds',now());
    INSERT INTO practice_items(session_id,position,problem_id,recommended_rating,recommended_tags)
      SELECT 990001,3,problem_id,recommended_rating,recommended_tags FROM practice_items
      WHERE session_id=${second.id} AND position=1;
    UPDATE submissions SET submitted_at=date_trunc('second',now())-interval '2 seconds', verdict='TESTING'
      WHERE cf_submission_id=6002;
    INSERT INTO submissions(cf_submission_id,profile_id,problem_id,submitted_at,programming_language,verdict)
      SELECT 6199,1,problem_id,now()-interval '1 second','C++','OK' FROM submissions WHERE cf_submission_id=6002;
    DO $$ DECLARE report_data jsonb;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM practice_follow_ups WHERE session_id=${second.id} AND position=1
                     AND outcome='judging' AND pending=1 AND attempts=0 AND next_assignment IS NOT NULL)
         OR NOT EXISTS (SELECT 1 FROM practice_progress WHERE session_id=990001 AND position=3
                        AND settled=1 AND pending=0 AND accepted_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Same-second boundary or ordinary reassignment incorrectly attributed';
      END IF;
      UPDATE submissions SET verdict='WRONG_ANSWER' WHERE cf_submission_id=6002;
      SELECT report INTO report_data FROM learning_analytics;
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(report_data->'followUps') e
                     WHERE e->>'id'='${second.id}' AND e->>'state'='attempted' AND e->>'reassignedDay' IS NOT NULL)
         OR NOT EXISTS (SELECT 1 FROM diagnostic_follow_ups WHERE run_id=${followup.focus.run}
                        AND round_accepted=1 AND schedule<>'pending')
         OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(training_progress(${followup.focus.run})#>'{detail,exercises}') e
                        WHERE e->>'id'='${second.id}' AND e->>'outcome'='attempted' AND e->>'reassignedDay' IS NOT NULL) THEN
        RAISE EXCEPTION 'Ordinary AC was attributed to an older follow-up or blocked the queue';
      END IF;
      UPDATE submissions SET verdict='OK' WHERE cf_submission_id=6002;
      IF NOT EXISTS (SELECT 1 FROM practice_follow_ups WHERE session_id=${second.id} AND position=1
                     AND outcome='accepted' AND attempts=1 AND pending=0 AND late) THEN
        RAISE EXCEPTION 'Delayed verdict from the original window was lost';
      END IF;
      INSERT INTO practice_review_runs(id,session_id,position,reflection,perception,decision,focus_state)
        OVERRIDING SYSTEM VALUE SELECT 990002,session_id,position,reflection,perception,decision,'confirmed'
        FROM practice_review_runs WHERE id=${followup.focus.run};
      INSERT INTO diagnostic_memory(run_id,profile_id,problem_id,topic,issue_key,skill_key)
        SELECT 990002,profile_id,problem_id,topic,issue_key,skill_key FROM diagnostic_memory
        WHERE run_id=${followup.focus.run};
      IF (review_issue_history(${second.id},1)#>'{history,0}') @>
          '{"origin":true,"runId":${followup.focus.run},"variantContest":706,"schedule":"inactive"}' IS NOT TRUE THEN
        RAISE EXCEPTION 'Reanalysis displaced the original exercise in review history';
      END IF;
    END $$; ROLLBACK;`);
  // The older exercise was solved after the newer one was skipped.
  fixtureSql(`UPDATE submissions SET verdict='WRONG_ANSWER' WHERE cf_submission_id=6004;
    UPDATE practice_items SET skipped_at=clock_timestamp() WHERE session_id=${finalGroup.id} AND position=1;
    UPDATE submissions SET submitted_at=clock_timestamp() WHERE cf_submission_id=6002`);
  const late = await activeRound();
  assert.equal(late.roundAccepted, 1);
  assert.equal(late.schedule, "spacing");
  const revisedTraining = (await training(followup.focus.run)).detail.exercises;
  assert.equal(revisedTraining.find(e => e.id === second.id).late, true);
  assert.equal(revisedTraining.find(e => e.id === finalGroup.id).outcome, "skipped");
  assert.equal(late.preview, undefined);
  fixtureSql("UPDATE submissions SET verdict='OK' WHERE cf_submission_id=6004");
  const skippedAC = (await training(followup.focus.run)).detail.exercises.find(e => e.id === finalGroup.id);
  assert.equal(skippedAC.skipped, true);
  assert.equal(skippedAC.outcome, "accepted");
  fixtureSql(`UPDATE practice_items SET skipped_at=NULL WHERE session_id=${finalGroup.id} AND position=1`);
  assert.equal((await activeRound()).schedule, "complete");
  assert.equal(calls.length, beforeSpacing);
  console.log("Stale candidate, spacing, difficulty progression and completion checks passed.");

  const question = await review(2, { status: "question", question: "哪一步可能遗漏答案？" },
    "question", undefined, "1", "", supplement.attempt);
  await api("review", { ...staleRequest, expected: { attempt: supplement.attempt } }, 409);
  assert.equal(question.focus, null);
  assert.equal(calls.at(-1).input.truth.statement.description, "Compare a_{i} < a_{j}.");
  assert.equal(calls.at(-1).input.truth.statement.examples[0].input, "1\n\n2");
  assert.equal(calls.at(-1).input.truth.statement.note, "1 < 2");
  assert.equal(calls.at(-1).input.truth.submissions.firstAcceptedSource.sameAsFirstSubmission, true);
  await api("review", { id: "1", position: 2, action: "answer", text: "回答", answerStatement: manualText,
    expected: { statement: "stale draft" } }, 409);
  const answer = await review(2, { evidenceRefs: ["A1"], skillEvidenceRefs: ["A1"] },
    "diagnosis", "我不知道要不要保留中点", "1", manualText);
  assert.equal(answer.statement, manualText);
  assert.equal(calls.at(-1).input.userReport.knownStatement, manualText);
  assert.equal(answer.focus.source, "automatic");
  assert.equal(answer.result.evidence[0].source, "answer");
  const single = await review(2, {
    evidenceRefs: ["R1", "A1", "S1", "S2", "S3", "S4"], skillEvidenceRefs: ["A1", "S3"],
  });
  assert.equal(single.result.evidence.length, 6);
  assert.equal(single.focus.source, "automatic");
  assert.equal(calls.at(-1).input.truth.submissions.adjacentDiffs.length, 0);
  assert.equal((await review(3, { status: "insufficient" }, "insufficient")).focus, null);
  assert.equal(calls.at(-1).input.truth.submissions.firstAcceptedSource, undefined);
  const sentStatement = calls.at(-1).input.truth.statement;
  assert.deepEqual(sentStatement.examples, [{input:"1\n\n2", output:"YES"}, {sampleNumber:3,input:"2 1",output:"NO"}]);
  assert.equal(sentStatement.omittedExamples, 1);
  assert.equal(sentStatement.truncated, true);
  assert.doesNotMatch(calls.at(-1).material, /do-not-pair|9{100}/);
  assert.match(calls.at(-1).system, /sampleNumber/);
  assert.deepEqual((await api("review?id=1&position=3")).perception.truth.statement, sentStatement);
  assert.match(calls.at(-1).input.missing.join(" "), /图片.*样例/);
  const topicOnly = { skillKey: "", skillReason: "", skillEvidenceRefs: [], evidenceRefs: ["R1"] };
  const quoted = await review(4, { ...topicOnly, topic: "", issueKey: "none", evidenceRefs: ["L1"],
    lineQuotes: { L1: { submissionId: "5006", quote: "if (ok) r = mid - 1;", line: 77 } } });
  assert.match(calls.at(-1).system, /lineQuotes/);
  assert.equal(quoted.result.lineQuotes, undefined);
  assert.deepEqual(quoted.result.evidence, [
    { ref: "L1", submissionId: "5006", quote: "if (ok) r = mid - 1;", line: 25 },
  ]);
  assert.ok(!JSON.stringify(quoted.perception.truth.submissions).includes("r = mid - 1"));
  assert.equal((await sourceOf(4, 5006)).source.split("\n")[24].trim(), quoted.result.evidence[0].quote);
  console.log("Skipped attempts, verified middle lines and scoped source access checks passed.");
  assert.equal((await review(4, topicOnly)).focus.topic, "binary search");
  assert.equal(calls.at(-1).input.truth.submissions.firstAcceptedSource, undefined);
  assert.equal((await review(4, { ...topicOnly, topic: "", issueKey: "none" })).focus, null);

  // Updating a note retires the old result from the actionable record filters.
  const entryFor = async status => (await api("records?type=reviews&page=1&status=" + status))
    .entries.find(e => e.id === "1" && e.position === 4);
  const changeNote = async text => api("review", {id:"1", position:4, action:"save", text});
  assert.ok(await entryFor("diagnosis"));
  const beforeNote = await activity();
  assert.equal((await changeNote("需要复查状态转移")).stale, true);
  const savedNote = await activity();
  assert.ok(savedNote.revision > beforeNote.revision);
  await changeNote("需要复查状态转移");
  assert.deepEqual(await activity(),savedNote);
  fixtureSql("BEGIN; UPDATE practice_items SET reflection='' WHERE session_id=1 AND position=4; ROLLBACK");
  assert.deepEqual(await activity(),savedNote);
  assert.equal(await entryFor("diagnosis"), undefined);
  assert.equal((await entryFor("notes")).summary, null);
  await review(4, {status:"question",question:"怎么初始化？"}, "question");
  assert.equal((await entryFor("question")).summary, "怎么初始化？");
  const beforeEdit = calls.length;
  const edited = await changeNote("新的做题思路");
  assert.equal(edited.stale, true);
  assert.equal(edited.result.question, "怎么初始化？");
  assert.equal(await entryFor("question"), undefined);
  assert.equal((await entryFor("notes")).note, "新的做题思路");
  await api("review", {id:"1",position:4,action:"answer",text:"旧追问的回答"}, 409);
  // Even with a historical review, a newly saved note can drive local practice.
  await finish(finalGroup.id);
  fixtureSql(`INSERT INTO problems(contest_id,problem_index,title,rating,tags)
      VALUES (95001,'A','Stack option',1200,ARRAY['data structures']);
    INSERT INTO problem_skills(contest_id,problem_index,skill_key,rationale)
      VALUES (95001,'A','data_structures_monotonic_stack','fresh note');
    UPDATE problems SET in_catalog=false WHERE contest_id=1850`);
  await changeNote("不是卡在贪心，而是卡在单调栈");
  const noteGroup = await api("practice", {});
  assert.equal(noteGroup.items[0].contest, 95001);
  assert.equal(noteGroup.items[0].focusSkill, "data_structures_monotonic_stack");
  assert.equal(noteGroup.recommendation.origin, undefined);
  await finish(noteGroup.id);
  fixtureSql("UPDATE problems SET in_catalog=true WHERE contest_id=1850");
  assert.equal(calls.length, beforeEdit);

  const addGeometry = contest => fixtureSql(`INSERT INTO problems(contest_id,problem_index,title,rating,tags)
    VALUES (${contest},'A','Geometry ${contest}',1200,ARRAY['geometry'])`);
  const geometry = { ...topicOnly, topic: "geometry", issueKey: "other" };
  const readEntry = async (position, run) => (await api("review?id=1&position=" + position))
    .history.find(entry => String(entry.runId) === run);
  addGeometry(94001);
  const older = (await review(3, geometry)).focus.run;
  assert.equal((await readEntry(3, older)).preview.contest, 94001);
  const newer = (await review(4, geometry)).focus.run;
  const beforePreviews = calls.length;
  const displaced = await readEntry(3, older);
  assert.equal(displaced.preview, null);
  assert.equal(displaced.previewIssue, "claimed");
  assert.equal((await readEntry(4, newer)).preview.contest, 94001);
  addGeometry(94002);
  const separate = [await readEntry(3, older), await readEntry(4, newer)];
  assert.deepEqual(new Set(separate.map(entry => entry.preview.contest)), new Set([94001, 94002]));
  assert.ok(separate.every(entry => entry.previewIssue === undefined));
  assert.equal(separate[0].preview.next, false);
  fixtureSql(`CREATE TABLE test_held_catalog AS
    SELECT id FROM problems WHERE in_catalog AND contest_id NOT IN (94001,94002);
    UPDATE problems SET in_catalog=false WHERE id IN (SELECT id FROM test_held_catalog)`);
  const sparse = await readEntry(4, newer);
  assert.equal(sparse.preview, null);
  assert.equal(sparse.previewIssue, "smallPool");
  fixtureSql("UPDATE problems SET in_catalog=true WHERE id IN (SELECT id FROM test_held_catalog)");
  assert.equal((await readEntry(4, newer)).preview.contest, separate[1].preview.contest);
  assert.equal(calls.length, beforePreviews);
  console.log("Competing diagnoses, refreshed previews and small pool checks passed.");

  // Keep the evidence fixed while varying the mock diagnosis. This checks the
  // shared validator and queue, not the model's ability to recognize a skill.
  const options = input.truth.skillOptions;
  const topics = new Set(options.map(skill => skill.topic));
  assert.deepEqual(topics, new Set(input.truth.topicOptions));
  assert.ok(options.length >= 76);
  for (const { topic, key, label, criterion } of options) {
    const checked = await review(1, {
      topic, skillKey: key, skillReason: criterion, skills: [label], issueKey: "other",
      summary: label, practice: "用最小样例验证关键步骤。", evidenceRefs: refs,
      skillEvidenceRefs: ["C1", "C2", "C3", "AC2"],
    });
    assert.equal(checked.result.skillKey, key, key);
    assert.equal(checked.focus?.source, "automatic", key);
    assert.equal(checked.focus.topic, topic, key);
    assert.equal(checked.focus.skillLabel, label, key);
    assert.deepEqual(new Set(checked.result.evidence.map(e => e.ref)), new Set(refs), key);
  }
  console.log("Six-reference review checks passed for %d topics and %d skills.", topics.size, options.length);
  await review(4, {status:"question",question:"哪里出现了偏差？"}, "question");
  await review(4, {status:"question",question:"最小反例是什么？"}, "question", "区间边界不对");
  const last = await review(4, {evidenceRefs:["A2"], skillEvidenceRefs:["A2"]}, "diagnosis", "只有一个数时边界没有缩小");
  assert.equal(last.result.evidence[0].ref, "A2");
  assert.doesNotMatch(calls.at(-1).system, /"status":"question"/);
  assert.match(calls.at(-1).system, /"enum":\["diagnosis","insufficient"\]/);
  await checkQueuedMaterials();
  await api("review-model", { action: "unbind" });
  finishReason = "length";
  const truncated = await review(1, {}, "failed");
  assert.match(truncated.result.summary, /截断/);
  assert.equal(truncated.model.source, "local");
  await api("review", {id:"1", position:1, action:"retryLocal", text:"", expected:{attempt:truncated.attempt}}, 409);
  assert.equal(truncated.perceptionModel.source, "deepseek");
  assert.equal(truncated.previousDiagnosis.topic, options.at(-1).topic);
  finishReason = "stop";
  fixtureSql(`UPDATE problem_statement_cache SET sections=jsonb_set(sections,'{description}',
    to_jsonb(repeat('Long description. ',400)||'END OF STATEMENT'))
    WHERE problem_id=(SELECT id FROM problems WHERE contest_id=474 AND problem_index='B')`);
  const local = await review(1, {}, "diagnosis", undefined, "1", manualText);
  assert.equal(calls.at(-1).model, "qwen-feedback");
  assert.equal(calls.at(-1).input.variantOptions, undefined);
  assert.deepEqual(local.perception.truth.statement.truncatedFields, ["description"]);
  assert.match(local.perception.truth.statement.description, /中间内容已省略.*END OF STATEMENT$/s);
  assert.equal(calls.at(-1).input.userReport.knownStatement, manualText);
  assert.equal(local.focus.source, "automatic");
  await review(3, { status: "insufficient" }, "insufficient", undefined, "1", manualText);
  assert.equal(calls.at(-1).input.userReport.knownStatement, manualText);
  console.log("Automatic review and scheduling checks passed.");
  await sync.verify(api, review, calls, manualText, fixtureSql);
  // Isolate a 13-problem history from the other fixtures. An unresolved
  // pre-AC verdict cannot displace a settled sample at the 12-problem cutoff.
  fixtureSql(`UPDATE profiles SET rating=3200 WHERE id=1;
    INSERT INTO problems(contest_id,problem_index,title,rating,tags)
      SELECT 96000+i,'A','Sample '||i,3200,ARRAY['math'] FROM generate_series(1,21) i;
    INSERT INTO submissions(cf_submission_id,profile_id,problem_id,submitted_at,programming_language,verdict)
      SELECT 2000000+i*10+j,1,p.id,now()-(20-i)*interval '1 minute','C++',
        CASE WHEN i=13 AND j=1 THEN 'TESTING' WHEN i=13 OR i<=9 THEN 'OK' ELSE 'WRONG_ANSWER' END
      FROM generate_series(1,13) i JOIN problems p ON p.contest_id=96000+i
      CROSS JOIN LATERAL generate_series(1,CASE i WHEN 13 THEN 2 WHEN 10 THEN 3 ELSE 1 END) j`);
  const sample = async expected => {
    const group = await api("practice", {});
    const {sample, easy, blocked} = group.recommendation;
    assert.deepEqual([sample, easy, blocked, group.target], expected);
    await finish(group.id);
  };
  await sample([12, 9, 1, 3300]);
  fixtureSql("UPDATE submissions SET verdict='WRONG_ANSWER' WHERE cf_submission_id=2000131");
  await sample([12, 8, 1, 3200]);
  console.log("Difficulty sample boundary and delayed verdict checks passed.");
  fixtureSql(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM practice_reviews WHERE pending_statement IS NOT NULL) THEN
      RAISE EXCEPTION 'Completed review retained pending statement';
    END IF;
  END $$`);
} finally {
  mock.close();
  mock.closeAllConnections();
}
