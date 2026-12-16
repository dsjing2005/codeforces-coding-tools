// Run on Windows after building the backend. All credentials and model replies here are synthetic.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");

const root = path.resolve(__dirname, "..");
const scratch = fs.mkdtempSync(path.join(root, "build", "review-model-flow-"));
const pgData = path.join(scratch, "postgres");
let webPort, dbPort, fixturePort, lazyPort, conflictPort, timeoutPort;
const pg = (...parts) => path.join(root, "tools", "postgresql", "bin", ...parts);
const connection = () => ["-X", "-w", "-qAt", "-h", "127.0.0.1", "-p", dbPort, "-U", "cf_guide", "-d", "postgres",
  "-v", "ON_ERROR_STOP=1"];
const exec = (program, args, options = {}) =>
  execFileSync(program, args.map(String), { cwd: root, windowsHide: true, encoding: "utf8", ...options })?.trim() ?? "";
const sql = query => exec(pg("psql.exe"), [...connection(), "-c", "SET client_min_messages TO WARNING", "-c", query]);
const migrate = () => exec(pg("psql.exe"), [...connection(), "-c", "SET client_min_messages TO WARNING", "-f", path.join(root, "schema.sql")]);
const [binaryArg, webRootArg] = process.argv.slice(2).filter(argument => !argument.startsWith("--"));
const binary = path.resolve(binaryArg ?? path.join(root, "build/backend/Release/cf_guide.exe"));
const webRoot = path.resolve(webRootArg ?? path.join(root, "frontend/dist"));
const mockKey = "synthetic-key-for-review-fixture";
const historyIds = Array.from({ length: 42 }, (_, index) => String(900001 + index));
const firstAcceptedAttempt = 31;
const firstSource = "int value = 1;\r\n" + Array.from({ length: 35 }, (_, n) =>
  `\tint first_version_${n} = ${n};`).join("\r\n") + '\r\n// 中文、引号与符号 "<&"\r\n';
const calls = [];
const held = new Map();
const escaped = text => "'" + text.replaceAll("'", "''") + "'";
let backend, backendLog, postgresStarted = false, blocker;
let olderSourceAvailable = false;
const olderSubmission = 971021;
const sourceOffsets = [];
const algorithmCases = require("../mcp/codeforces-cases.json");
const judgedSubmissions = [];
let problemWorkflow = false;

const json = (response, code, body) => {
  response.writeHead(code, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
};
const fixture = http.createServer(async (request, response) => {
  try {
    const { pathname, searchParams } = new URL(request.url, "http://localhost");
    if (pathname === "/health") return json(response, 200, { status: "ok" });
    if (pathname === "/v1/models") return json(response, 200, { data: [{ id: "qwen-feedback" }] });
    if (pathname === "/models") {
      assert.equal(request.headers.authorization, "Bearer " + mockKey);
      return json(response, 200, { data: [{ id: "deepseek-flash" }] });
    }
    if (pathname === "/api/user.info") return json(response, 200, {
      status: "OK", result: [{handle: "ModelFixture", rating: problemWorkflow ? 2800 : 1400,
        maxRating: problemWorkflow ? 2800 : 1400}],
    });
    if (pathname === "/api/user.rating") return json(response, 200, {status: "OK", result: []});
    if (pathname === "/api/contest.list") return json(response, 200, {
      status: "OK", result: [
        {id: 2026, name: "Fixture contest", phase: "BEFORE", startTimeSeconds: 1820000000, durationSeconds: 7200},
      ],
    });
    if (pathname === "/_e2e/submit" && request.method === "POST" && problemWorkflow) {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const input = JSON.parse(raw);
      const problem = algorithmCases.find(item => item.contest === input.contest && item.index === input.index);
      const code = new URLSearchParams(input.code).get("code");
      assert.ok(problem && code && judgedSubmissions.length < 2);
      const verdict = judgedSubmissions.length === 0 ? "WRONG_ANSWER" : "OK";
      judgedSubmissions.unshift({id: 975001 + judgedSubmissions.length, verdict, sourceCode: code,
        creationTimeSeconds: Math.floor(Date.now() / 1000), programmingLanguage: "GNU C++17",
        author: {members: [{handle: "ModelFixture"}]}, problem: {contestId: problem.contest, index: problem.index}});
      return json(response, 200, {verdict});
    }
    if (pathname === "/api/user.status") {
      const offset = Number(searchParams.get("from"));
      const count = Number(searchParams.get("count"));
      const signed = searchParams.has("apiSig");
      if (signed) sourceOffsets.push(offset);
      const records = problemWorkflow ? judgedSubmissions.map(({sourceCode, ...metadata}) =>
        signed ? {...metadata, sourceCode} : metadata) : Array.from({ length: 132 }, (_, index) => {
        const id = 971132 - index;
        return { id, creationTimeSeconds: 1770000000 - index, programmingLanguage: "C++",
          verdict: "WRONG_ANSWER", author: {members: [{handle: "ModelFixture"}]},
          problem: {contestId: 8844, index: "A"},
          ...(signed && (id !== olderSubmission || olderSourceAvailable) ? {sourceCode: "int main() {}"} : {}) };
      });
      return json(response, 200, {status: "OK", result: records.slice(offset - 1, offset - 1 + count)});
    }
    if (pathname === "/problemset/problem/8833/A") {
      calls.push({ source: "statement", id: "blocked-before-send" });
      await held.get("blocked-before-send");
      return json(response, 404, {});
    }
    if (pathname === "/problemset/problem/8813/A") {
      response.writeHead(200,{"Content-Type":"text/html"});
      return response.end(`<div class="problem-statement"><div class="header">SECRET_TITLE
        <div class="time-limit">2 seconds</div><div class="memory-limit">256 MB</div></div>
        <p>${"t".repeat(1600)} FULL_END</p><div class="input-specification">n</div>
        <div class="output-specification">n</div><div class="sample-tests">
        ${[1,2,3].map(n=>'<div class="input"><pre>'+n+'</pre></div><div class="output"><pre>'+n+'</pre></div>').join("")}
        </div></div>`);
    }
    if (pathname !== "/v1/chat/completions" && pathname !== "/chat/completions") return json(response, 404, {});
    const cloud = pathname === "/chat/completions";
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    assert.equal(body.model, cloud ? "deepseek-flash" : "qwen-feedback");
    assert.equal(body.response_format.type, cloud ? "json_object" : "json_schema");
    if (cloud) {
      assert.equal(request.headers.authorization, "Bearer " + mockKey);
      assert.equal(body.thinking.type, "disabled");
    } else {
      assert.equal(request.headers.authorization, undefined);
      assert.equal(body.chat_template_kwargs.enable_thinking,
        process.argv.includes("--solver-thinking") && body.max_tokens===4096);
    }
    const material = JSON.parse(body.messages[1].content);
    if (material.statement) {
      assert.equal(cloud,false);
      return await require("./assist-fixture.cjs").reply(body, material, response, json);
    }
    const mock = require("./assist-fixture.cjs");
    if (mock.coachCase) {
      assert.equal(cloud,false);
      return json(response,200,{choices:[{finish_reason:"stop",message:{
        content:JSON.stringify(mock.coach(mock.coachCase,material))}}]});
    }
    const id = material.userReport.reflection;
    calls.push({ source: cloud ? "deepseek" : "local", id, answers: material.userReport.answers });
    if (problemWorkflow && id === require("../mcp/playwright-e2e.cjs").feedback) {
      assert.equal(cloud, false);
      const submissions = material.truth.submissions;
      assert.deepEqual(submissions.timeline.map(item => item.verdict), ["WRONG_ANSWER", "OK"]);
      assert.equal(submissions.firstSubmissionSource.source, "int answer = 0;");
      assert.equal(submissions.adjacentDiffs.length, 1);
      assert.match(submissions.adjacentDiffs[0].diff, /\+ int answer = 1;/);
      return json(response, 200, {choices: [{finish_reason: "stop", message: {content: JSON.stringify({
        status: "diagnosis", issueKey: "implementation", topic: "implementation", evidenceRefs: ["C1", "R1"],
      })}}]});
    }
    if (id.startsWith("repair-long ")) {
      const [diff] = material.truth.submissions.adjacentDiffs;
      assert.match(diff.diff, /NEW HEADER/);
      assert.match(diff.diff, /\+ return correct_value;/);
      assert.equal(diff.truncated, false);
      assert.match(material.userReport.reflection, /main-obstacle-is-here$/);
      assert.match(material.userReport.answers[0].answer, /answer-tail$/);
    }
    if (id === "repair-diagnosis" && cloud) {
      const attempts = calls.filter(call => call.id === id).length;
      if (attempts === 2) return json(response, 503, {});
      const topic = attempts === 3 ? ["implementation"] : "implementation";
      return json(response, 200, {choices: [{finish_reason: "stop", message: {content: JSON.stringify({
        status: "diagnosis", topic, issueKey: "implementation", evidenceRefs: ["R1"],
      })}}]});
    }
    if (held.has(id)) await held.get(id);
    if (["full-history", "partial-history", "invalid-history-ref", "missing-history-ref",
      "mixed-history-ref", "report-only-history-ref"].includes(id)) {
      const submissions = material.truth.submissions;
      assert.deepEqual(submissions.firstSubmissionSource, { submissionId: historyIds[0], source: firstSource });
      assert.deepEqual(submissions.timeline.map(entry => entry.id), historyIds.slice(0, firstAcceptedAttempt));
      assert.equal(submissions.firstAccepted, historyIds[firstAcceptedAttempt - 1]);
      const expectedPairs = historyIds.slice(1, firstAcceptedAttempt).flatMap((after, index) =>
        [3, 12, 13, 19, 20].includes(index + 2) ? [] : [[historyIds[index], after]]);
      assert.deepEqual(submissions.adjacentDiffs.map(diff => [diff.before, diff.after]), expectedPairs);
      const diffAt = attempt => submissions.adjacentDiffs.find(diff => diff.after === historyIds[attempt - 1]);
      assert.match(diffAt(17).diff, /- int value = 16;\n\+ int value = 17;/);
      assert.match(diffAt(firstAcceptedAttempt).diff, /- int value = 30;\n\+ int value = 31;/);
      assert.match(diffAt(28).diff, /\+ int guard = 1;/);
      assert.equal(diffAt(25).truncated, true);
      assert.equal(submissions.sourceSnapshot, undefined);
      const acceptedDiff = diffAt(firstAcceptedAttempt);
      const selected = cloud ? [diffAt(28)] : [diffAt(17), acceptedDiff];
      const evidenceRefs = {
        "full-history": selected.flatMap(diff => diff.citations.map(citation => citation.ref)),
        "partial-history": [diffAt(17).citations[0].ref, acceptedDiff.citations[1].ref],
        "invalid-history-ref": [diffAt(28).citations[0].ref, "C99999"],
        "missing-history-ref": [],
        "mixed-history-ref": [acceptedDiff.citations[1].ref, "R1", "A1"],
        "report-only-history-ref": ["R1"],
      }[id];
      const reportOnly = id === "report-only-history-ref";
      if (reportOnly) {
        const allowed = body.response_format.schema.properties.evidenceRefs.items.enum;
        assert.ok(allowed.includes("R1") && allowed.includes("A1"));
      }
      return json(response, 200, { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        status: "diagnosis", topic: reportOnly ? "implementation" : "",
        issueKey: reportOnly ? "implementation" : "none", evidenceRefs,
      }) } }] });
    }
    if (id === "first-accepted-source") {
      const submissions = material.truth.submissions;
      assert.deepEqual(submissions.firstSubmissionSource, { submissionId: "980001", source: firstSource });
      assert.deepEqual(submissions.timeline.map(entry => entry.id), ["980001"]);
      assert.deepEqual(submissions.adjacentDiffs, []);
      assert.equal(submissions.sourceSnapshot.submissionId, "980001");
    }
    if (id === "missing-first-source") {
      const submissions = material.truth.submissions;
      assert.equal(submissions.firstSubmissionSource, undefined);
      assert.equal(submissions.firstAccepted, null);
      assert.deepEqual(submissions.timeline.map(entry => entry.id), ["979001", "979002", "979003"]);
      assert.deepEqual(submissions.adjacentDiffs.map(diff => [diff.before, diff.after]), [["979002", "979003"]]);
      assert.ok(material.missing.includes("未获取首次提交的完整源码"));
    }
    const decision = id === "recover-unsent" && cloud
      ? { status: "question", question: "What narrowed your search?" }
      : { status: "insufficient", summary: "Fixture result" };
    json(response, 200, { choices: [{ finish_reason: "stop", message: { content: JSON.stringify(decision) } }] });
  } catch (error) {
    console.error("Fixture validation error",error.name,error.code);
    json(response, 500, {});
  }
});

async function waitFor(operation, label, timeout = 15000) {
  const end = Date.now() + timeout;
  let lastError;
  while (Date.now() < end) {
    try {
      const result = await operation();
      if (result) return result;
    } catch (error) { lastError = error; }
    await sleep(150);
  }
  throw Error("Timed out waiting for " + label, { cause: lastError });
}
const listen = (server, port) => new Promise((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve));
async function allocatePorts(count) {
  const reservations = Array.from({length: count}, () => net.createServer());
  try {
    await Promise.all(reservations.map(server => listen(server, 0)));
    return reservations.map(server => server.address().port);
  } finally {
    await Promise.all(reservations.filter(server => server.listening).map(server =>
      new Promise(resolve => server.close(resolve))));
  }
}
const getCount = (source, id) => calls.filter(call => call.source === source && call.id === id).length;
const seen = (source, id) => waitFor(() => getCount(source, id) > 0, source + " " + id);
const gate = id => {
  let release;
  held.set(id, new Promise(resolve => { release = resolve; }));
  return release;
};

async function api(route, body, expected = 200) {
  const response = await fetch("http://127.0.0.1:" + webPort + route, body
    ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const result = await response.json();
  assert.equal(response.status, expected, JSON.stringify(result));
  return result;
}
const review = (id, position) => api("/api/review?id=" + id + "&position=" + position);
const submit = (id, position, reflection, action = "analyze") => api("/api/review",
  { id: String(id), position, action, text: action === "answer" || action === "save" ? reflection : "",
    ...(action === "analyze" || action === "retryLocal" ? { reflection } : {}) }, 202);
const bind = () => api("/api/review-model", { action: "bind", key: mockKey });
const unbind = () => api("/api/review-model", { action: "unbind" });
const state = (id, position, expected, timeout) => waitFor(async () => {
  const current = await review(id, position);
  return current.state === expected ? current : false;
}, id + "/" + position + " " + expected, timeout);
const models = {
  local: { source: "local", name: "qwen-feedback" },
  deepseek: { source: "deepseek", name: "deepseek-flash" },
};

async function startBackend(modelPort = fixturePort, extra = {}) {
  backend = spawn(binary, [webPort, dbPort, webRoot, "fixture", modelPort], {
    cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, CF_API_ORIGIN: "http://127.0.0.1:" + fixturePort,
      CF_DEEPSEEK_TEST_PORT: String(fixturePort), ...extra },
  });
  backendLog = "";
  for (const stream of [backend.stdout, backend.stderr]) stream.on("data", chunk => { backendLog += chunk; });
  await waitFor(async () => (await api("/healthz")).ok === true, "backend health");
}

async function stopBackend() {
  if (!backend) return;
  const process = backend;
  backend = null;
  if (process.exitCode !== null || process.signalCode !== null) return;
  const closed = new Promise(resolve => process.once("exit", resolve));
  process.kill();
  await Promise.race([closed, sleep(8000).then(() => { throw Error("Backend did not exit"); })]);
}

async function lockProfile() {
  blocker = spawn(pg("psql.exe"), connection().map(String), { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
  let output = "";
  blocker.stdout.on("data", chunk => { output += chunk; });
  blocker.stdin.write("BEGIN; SELECT id FROM profiles WHERE id=1 FOR UPDATE; SELECT 'LOCKED';\n");
  await waitFor(() => output.includes("LOCKED"), "test database row lock");
}

function seed() {
  sql(`INSERT INTO profiles(handle,rating,coverage_anchor)
      VALUES('ModelFixture',1400,(now() AT TIME ZONE 'Asia/Shanghai')::date);
    INSERT INTO coverage_periods(profile_id,starts_on,target_tags)
      SELECT id,coverage_anchor,ARRAY['implementation'] FROM profiles;
    INSERT INTO practice_sessions(profile_id,period_start,target_rating,recommended_at,ended_at)
      SELECT id,coverage_anchor,1400,now()-interval '3 hours',now()-interval '2 hours'
      FROM profiles CROSS JOIN generate_series(1,4);
    INSERT INTO problems(contest_id,problem_index,title,rating,tags)
      SELECT 8800+s.id*10+n,ntext,'Fixture problem',1400,ARRAY['implementation']
      FROM practice_sessions s CROSS JOIN (VALUES (1,'A'),(2,'A'),(3,'A'),(4,'A')) indexes(n,ntext);
    INSERT INTO practice_items(session_id,position,problem_id,recommended_rating,recommended_tags)
      SELECT s.id,p.contest_id-(8800+s.id*10),p.id,p.rating,p.tags FROM practice_sessions s
      JOIN problems p ON p.contest_id BETWEEN 8801+s.id*10 AND 8804+s.id*10;
    INSERT INTO problem_statement_cache(problem_id,sections)
      SELECT id,'{"description":"Fixture","input":"N","output":"Answer","examples":[]}'
      FROM problems WHERE contest_id BETWEEN 8811 AND 8844 AND contest_id<>8833;
    INSERT INTO practice_reviews(session_id,position,state,result)
      VALUES(4,4,'insufficient','{"summary":"Legacy history"}');
    INSERT INTO practice_review_runs(session_id,position,reflection,perception,decision)
      VALUES(4,4,'','{}','{"status":"insufficient"}')`);
}

function checkAnalytics() {
  const empty = JSON.parse(sql("SELECT report FROM learning_analytics"));
  assert.equal(empty.total, 0);
  assert.equal(empty.seconds, null);
  assert.equal(empty.days.length, 30);
  assert.equal(empty.weeks.length, 12);
  const stats = JSON.parse(sql(`BEGIN;
    UPDATE problems SET tags=ARRAY['dp','greedy'] WHERE contest_id=8811;
    INSERT INTO submissions(cf_submission_id,profile_id,problem_id,submitted_at,verdict,programming_language)
      SELECT n,1,p.id,s.recommended_at+interval '20 minutes',v,'C++'
      FROM (VALUES (1,8811,'WRONG_ANSWER'),(2,8811,'OK'),(3,8812,'OK'),
                   (4,8813,'TESTING'),(5,8814,'WRONG_ANSWER')) AS x(n,c,v)
      JOIN problems p ON p.contest_id=c CROSS JOIN practice_sessions s WHERE s.id=1;
    INSERT INTO practice_timer_segments(session_id,item_position,started_at,stopped_at)
      SELECT id,1,recommended_at,recommended_at+interval '25 minutes' FROM practice_sessions WHERE id=1;
    SELECT report FROM learning_analytics;
    ROLLBACK;`));
  assert.deepEqual([stats.total,stats.solved,stats.first,stats.seconds,stats.timed], [3,2,1,1200,1]);
  assert.equal(stats.skills.length, 2);
  assert.ok(stats.skills.every(s => s.total === 1 && s.first === 0 && s.seconds === 1200));
  assert.deepEqual(stats.bands, [{low: 1400,total: 3,solved: 2}]);
  assert.equal(stats.days.reduce((sum,d) => sum+d.total,0), 3);
  assert.equal(stats.weeks.reduce((sum,w) => sum+w.total,0), 3);
  assert.ok(stats.weeks.some(w => w.rate === 33.3 && w.seconds === 1200));
  const levels = JSON.parse(sql(`BEGIN;
    INSERT INTO rating_changes VALUES (1,102,'Later',10,1300,1400,now()),
      (1,101,'Earlier',20,1200,1300,now()-interval '7 days');
    UPDATE problems SET rating=CASE WHEN contest_id<8830 THEN 800 ELSE 2000 END,
      tags=CASE WHEN contest_id<8830 THEN ARRAY['dp'] ELSE ARRAY['graphs'] END;
    INSERT INTO submissions(cf_submission_id,profile_id,problem_id,submitted_at,verdict,programming_language)
      SELECT id,1,id,now(),'OK','C++' FROM problems;
    SELECT report FROM learning_analytics;
    ROLLBACK;`));
  assert.deepEqual(levels.ratings.map(r=>r.value), [1300,1400]);
  assert.ok(levels.skills.every(s=>s.total===8 && s.first===8 && s.timed===0));
  assert.ok(levels.skills.find(s=>s.tag==="graphs").score > levels.skills.find(s=>s.tag==="dp").score);
  console.log("PASS analytics deduplicates, orders ties, excludes pending verdicts and clips timers at AC");
}

async function checkRouting() {
  await startBackend();
  await submit(1, 4, "save-only", "save");
  assert.equal(calls.length, 0);
  assert.equal((await review(1, 4)).state, "idle");
  assert.equal((await review(4, 4)).model, null);
  const releaseLocal = gate("local-busy");
  await submit(1, 1, "local-busy");
  await seen("local", "local-busy");
  assert.deepEqual((await submit(1, 2, "local-after-bind")).model, models.local);
  assert.equal((await review(1, 2)).state, "queued");
  await bind();
  assert.equal((await api("/api/dashboard")).reviewModel, "deepseek");
  assert.equal(sql("SELECT encrypted_key=" + escaped(mockKey) + " FROM deepseek_authorization"), "f");
  releaseLocal();
  assert.deepEqual((await state(1, 2, "insufficient")).model, models.local);
  assert.equal(getCount("deepseek", "local-after-bind"), 0);

  const releaseStatement = gate("blocked-before-send");
  await submit(3, 3, "cloud-preparing");
  await seen("statement", "blocked-before-send");
  assert.equal((await review(3, 3)).cloudStarted, false);
  assert.deepEqual((await submit(1, 3, "cancel-queued")).model, models.deepseek);
  assert.equal((await review(1, 3)).state, "queued");
  await unbind();
  assert.equal((await state(3, 3, "cancelled")).cloudStarted, false);
  assert.deepEqual((await state(1, 3, "cancelled")).model, models.deepseek);
  await bind();
  assert.deepEqual((await submit(1, 3, "cancel-queued", "retryLocal")).model, models.local);
  releaseStatement();
  await state(1, 3, "insufficient");
  assert.equal(getCount("deepseek", "cloud-preparing") + getCount("deepseek", "cancel-queued"), 0);
  assert.equal(getCount("local", "cancel-queued"), 1);
  console.log("PASS enqueue fixes routing, unbind cancels queued/preparing cloud jobs, and local retry is explicit");
}

async function checkRecovery() {
  const closeOnWire = gate("cloud-on-wire");
  await submit(2, 1, "cloud-on-wire");
  await seen("deepseek", "cloud-on-wire");
  assert.equal((await review(2, 1)).cloudStarted, true);
  await submit(2, 2, "recover-unsent");
  assert.equal((await review(2, 2)).state, "queued");
  await stopBackend();
  closeOnWire();
  // Recreate a populated pre-assist database before testing the idempotent upgrade.
  sql("DROP TABLE practice_assist_runs");
  sql(`INSERT INTO practice_reviews(session_id,position,state) VALUES(2,4,'queued');
    UPDATE practice_items SET reflection='legacy-pending' WHERE session_id=2 AND position=4;
    INSERT INTO practice_reviews(session_id,position,state,model_source,model_name)
      VALUES(4,3,'running','deepseek','deepseek-flash');
    UPDATE practice_items SET reflection='recover-preparing' WHERE session_id=4 AND position=3`);
  migrate();
  migrate();
  assert.equal(sql("SELECT model_source||'|'||model_name FROM practice_reviews WHERE session_id=2 AND position=4"),
    "local|qwen-feedback");
  await startBackend();
  assert.match((await state(2, 1, "cloud_unknown")).result.summary, /结果未知/);
  assert.deepEqual((await state(2, 2, "question")).model, models.deepseek);
  assert.deepEqual((await state(2, 4, "insufficient")).model, models.local);
  assert.deepEqual((await state(4, 3, "insufficient")).model, models.deepseek);
  assert.equal(getCount("deepseek", "cloud-on-wire"), 1);
  assert.equal(getCount("deepseek", "recover-unsent"), 1);
  assert.equal(getCount("deepseek", "recover-preparing"), 1);
  assert.equal(getCount("deepseek", "legacy-pending"), 0);
  assert.equal((await review(4, 4)).model, null);

  const releaseResponse = gate("response-before-commit");
  await submit(2, 3, "response-before-commit");
  await seen("deepseek", "response-before-commit");
  await lockProfile();
  releaseResponse();
  await waitFor(() => sql(`SELECT count(*) FROM pg_stat_activity WHERE application_name='cf_guide'
    AND wait_event_type='Lock' AND query LIKE 'SELECT id FROM profiles WHERE id=1 FOR UPDATE%'`) === "1",
  "response received and result commit waiting on database lock");
  await stopBackend();
  blocker.stdin.end("ROLLBACK;\n");
  blocker = null;
  await startBackend();
  assert.deepEqual((await state(2, 3, "cloud_unknown")).model, models.deepseek);
  assert.equal(getCount("deepseek", "response-before-commit"), 1);
  assert.equal(sql("SELECT count(*) FROM practice_review_runs WHERE session_id=2 AND position IN (1,3)"), "0");
  await unbind();
  assert.deepEqual((await submit(2, 2, "Use a bounded predicate.", "answer")).model, models.local);
  const answered = await state(2, 2, "insufficient");
  assert.equal(answered.answers[0].answer, "Use a bounded predicate.");
  assert.equal(sql("SELECT string_agg(model_source,',' ORDER BY id) FROM practice_review_runs WHERE session_id=2 AND position=2"),
    "deepseek,local");
  console.log("PASS recovery retries only unsent work, including a crash after receiving a response");
}

async function checkFullHistory() {
  sql(`
    INSERT INTO submissions(cf_submission_id,profile_id,problem_id,submitted_at,programming_language,verdict)
      SELECT 900000+n,1,i.problem_id,now(),
        CASE WHEN n=19 THEN 'Python' ELSE 'C++' END,
        CASE WHEN n>=${firstAcceptedAttempt} THEN 'OK' ELSE 'WRONG_ANSWER' END
      FROM practice_items i CROSS JOIN generate_series(1,42) n
      WHERE i.session_id=1 AND i.position=4;
    INSERT INTO submission_sources(cf_submission_id,source_bytes)
      SELECT 900000+n,CASE WHEN n=1 THEN decode('${Buffer.from(firstSource).toString("base64")}','base64')
        ELSE convert_to('int value = ' ||
        (CASE n WHEN 3 THEN 2 WHEN 28 THEN 27 ELSE n END)::text || ';' ||
        CASE n WHEN 28 THEN chr(10) || 'int guard = 1;' WHEN 25 THEN chr(10) || repeat('x',4500) ELSE '' END,
        'UTF8') END
      FROM generate_series(1,42) n WHERE n<>12`);
  await submit(1, 4, "full-history");
  const local = await state(1, 4, "diagnosis");
  assert.deepEqual(local.model, models.local);
  assert.deepEqual(local.result.evidence.map(entry => entry.submissionId),
    [historyIds[15], historyIds[16], historyIds[29], historyIds[30]]);
  assert.match(local.result.summary, /#900016 与 #900017.*#900030 与 #900031/);
  const displayed = local.perception.truth.submissions;
  assert.deepEqual(displayed.timeline.map(entry => entry.id), historyIds);
  assert.equal(displayed.adjacentDiffs.at(-1).after, historyIds.at(-1));
  assert.equal(displayed.firstSubmissionSource, undefined);
  await bind();
  await submit(1, 4, "full-history");
  const cloud = await state(1, 4, "diagnosis");
  assert.deepEqual(cloud.model, models.deepseek);
  assert.deepEqual(cloud.result.evidence.map(entry => entry.quote), ["int guard = 1;"]);
  await submit(1, 4, "partial-history");
  const partial = await state(1, 4, "diagnosis");
  assert.deepEqual(partial.result.evidence.map(entry => [entry.submissionId, entry.side]),
    [[historyIds[15], "-"], [historyIds[30], "+"]]);
  assert.match(partial.result.summary, /#900016 与 #900017.*#900030 与 #900031/);
  await submit(1, 4, "invalid-history-ref");
  const invalid = await state(1, 4, "insufficient");
  assert.match(invalid.result.summary, /没有的证据编号/);
  await submit(1, 4, "missing-history-ref");
  const missing = await state(1, 4, "insufficient");
  assert.match(missing.result.summary, /没有给出可核对的源码引文/);
  sql(`UPDATE practice_reviews SET answers='[{"question":"Where did it fail?","answer":"During the state update."}]'
       WHERE session_id=1 AND position=4`);
  await submit(1, 4, "mixed-history-ref");
  const mixed = await state(1, 4, "diagnosis");
  assert.deepEqual(mixed.result.evidence.map(entry => [entry.source, entry.quote]),
    [[undefined, "int value = 31;"], ["reflection", "mixed-history-ref"], ["answer", "During the state update."]]);
  assert.match(mixed.result.summary, /还参考了你的复盘/);
  await unbind();
  await submit(1, 4, "report-only-history-ref");
  const reported = await state(1, 4, "diagnosis");
  assert.deepEqual(reported.result.evidence.map(entry => entry.source), ["reflection"]);
  assert.match(reported.result.summary, /^建议依据你的复盘/);
  console.log("PASS both models receive the complete first source and patches through the first AC; review still shows the full history");
  console.log("PASS valid one-sided references are accepted and missing or unknown references have distinct messages");
  console.log("PASS reflection and answer references remain valid when adjacent source diffs exist");
}

async function checkAcceptedSource() {
  sql(`
    INSERT INTO submissions(cf_submission_id,profile_id,problem_id,submitted_at,programming_language,verdict)
      SELECT submission,1,i.problem_id,now(),'C++',verdict
      FROM practice_items i CROSS JOIN (VALUES (980001,'OK'),(980002,'WRONG_ANSWER'),(980003,'OK')) x(submission,verdict)
      WHERE i.session_id=4 AND i.position=2;
    INSERT INTO submission_sources(cf_submission_id,source_bytes)
      SELECT id,decode('${Buffer.from(firstSource).toString("base64")}','base64') FROM (VALUES (980001),(980002)) x(id);
    INSERT INTO practice_reviews(session_id,position,state,result)
      VALUES (4,2,'insufficient','{"summary":"Saved review"}');
    INSERT INTO practice_review_runs(session_id,position,reflection,perception,decision)
      VALUES (4,2,'','{"truth":{"tags":[],"submissions":{"total":1,"withSource":1,"adjacentDiffs":[],
        "timeline":[{"id":"980001","time":1796041656,"verdict":"OK","hasSource":true}],
        "sourceSnapshot":{"submissionId":"980001","verdict":"OK","truncated":true,
        "citations":[{"line":1,"quote":"int value = 1;"}]}}},"userReport":{"reflection":"","knownStatement":""},
        "missing":[]}','{"status":"insufficient"}')`);
  const before = calls.length;
  const previous = await review(4, 2);
  assert.equal(previous.perception.truth.submissions.sourceSnapshot.truncated, true);
  assert.deepEqual(await api("/api/review/source?id=4&position=2&submission=980001"), { source: firstSource });
  await api("/api/review/source?id=4&position=1&submission=980001", undefined, 404);
  await api("/api/review/source?id=4&position=2&submission=980002", undefined, 404);
  await api("/api/review/source?id=4&position=2&submission=980003", undefined, 404);
  await api("/api/review/source?id=4&position=2&submission=invalid", undefined, 400);
  assert.equal(calls.length, before);
  console.log("PASS a saved review can fetch complete accepted source with original formatting and without calling a model");
  await submit(4, 2, "first-accepted-source");
  await state(4, 2, "insufficient");
  sql(`
    INSERT INTO submissions(cf_submission_id,profile_id,problem_id,submitted_at,programming_language,verdict)
      SELECT submission,1,i.problem_id,now(),'C++','WRONG_ANSWER'
      FROM practice_items i CROSS JOIN generate_series(979001,979003) x(submission)
      WHERE i.session_id=4 AND i.position=1;
    INSERT INTO submission_sources(cf_submission_id,source_bytes)
      SELECT submission,convert_to('int value = ' || submission::text || ';','UTF8')
      FROM generate_series(979002,979003) x(submission)`);
  await submit(4, 1, "missing-first-source");
  await state(4, 1, "insufficient");
  console.log("PASS first-attempt AC sends only the initial source; missing first source is reported and open histories reach the latest attempt");
}

async function checkRepairs() {
  const middle = Array.from({length: 265}, (_, i) => "int unchanged" + i + " = " + i + ";").join("\n");
  const before = Buffer.from("// OLD HEADER\n" + middle + "\nreturn wrong_value;\n").toString("base64");
  const after = Buffer.from("// NEW HEADER\n" + middle + "\nreturn correct_value;\n").toString("base64");
  const answer = "details ".repeat(60) + "answer-tail";
  sql(`
    INSERT INTO submissions(cf_submission_id,profile_id,problem_id,submitted_at,programming_language,verdict)
      SELECT i,1,p.id,now(),'C++',verdict FROM problems p
      CROSS JOIN (VALUES (966001,'WRONG_ANSWER'),(966002,'OK')) x(i,verdict) WHERE p.contest_id=8844;
    INSERT INTO submission_sources(cf_submission_id,source_bytes)
      VALUES (966001,decode('${before}','base64')), (966002,decode('${after}','base64'));
    UPDATE practice_reviews SET answers='[{"question":"Where?","answer":"${answer}"}]'
      WHERE session_id=4 AND position=4`);
  await submit(4, 4, "repair-long " + "details ".repeat(190) + "main-obstacle-is-here");
  await state(4, 4, "insufficient");
  console.log("PASS distant edits and the full reflection and answer reach the model");

  await bind();
  await submit(4, 1, "repair-diagnosis");
  const diagnosed = await state(4, 1, "diagnosis");
  await submit(4, 1, "repair-diagnosis");
  const failed = await state(4, 1, "failed");
  assert.deepEqual(failed.previousDiagnosis, diagnosed.result);
  assert.match(failed.result.summary, /DeepSeek 暂时无法/);
  assert.equal(sql("SELECT is_current FROM diagnostic_follow_ups WHERE session_id=4 AND position=1"), "t");
  await submit(4, 1, "repair-diagnosis");
  const malformed = await state(4, 1, "failed");
  assert.match(malformed.result.summary, /字段格式有误/);
  assert.deepEqual(malformed.previousDiagnosis, diagnosed.result);
  await unbind();
  console.log("PASS failed retries preserve the diagnosis; malformed replies are reported as format errors");

  sql(`INSERT INTO sync_states(profile_id,scope,status,checkpoint,last_success_at) VALUES
    (1,'catalog','ready','{}',now()),(1,'submissions','ready','{"complete":true,"watermark":0}',now())`);
  const count = () => sql("SELECT count(*) FROM submission_sources WHERE cf_submission_id=" + olderSubmission);
  const waitForSync = () => waitFor(async () => {
    const dashboard = await api("/api/dashboard");
    return dashboard.sync.sources?.status === "ready" && !dashboard.job.running;
  }, "source synchronization", 35000);
  await api("/api/sources", {key: "synthetic-source-key", secret: "synthetic-source-secret"}, 202);
  await waitForSync();
  assert.equal(count(), "0");
  assert.equal(sql("SELECT count(*) FROM submissions WHERE cf_submission_id=" + olderSubmission), "1");
  olderSourceAvailable = true;
  sourceOffsets.length = 0;
  await api("/api/sync", {}, 202);
  await waitForSync();
  assert.ok(sourceOffsets.includes(91));
  assert.equal(count(), "1");
  console.log("PASS manual source sync backfills an older missing submission");
}

const requestAssist = (level,extra={},expected=202) =>
  api("/api/assist",{id:"4",position:1,role:level?"hint":"solver",level,key:require("node:crypto").randomUUID(),...extra},expected);
const readAssist = (id="4",position=1) => api("/api/assist?id="+id+"&position="+position);
const finishedAssist = (run,id="4",position=1,timeout=15000) => waitFor(async()=>
  (await readAssist(id,position)).runs.find(r=>r.id===run.id && ["done","failed"].includes(r.state)),"assist "+run.id,timeout);

async function checkAssist() {
  const mock = require("./assist-fixture.cjs");
  const manual = require("./assist-dev.json")[0].statement;
  sql(`DELETE FROM problem_statement_cache WHERE problem_id=(SELECT id FROM problems WHERE contest_id=8813);
       INSERT INTO problems(contest_id,problem_index,title,rating,tags) VALUES(8899,'B','Variant',1400,ARRAY['implementation'])`);
  const full = await requestAssist(0,{id:"1",position:3});
  assert.equal((await finishedAssist(full,"1",3)).state,"done");
  const statement=mock.requests.at(-1).material.statement;
  assert.ok(statement.description.endsWith("FULL_END") && !JSON.stringify(statement).includes("SECRET_TITLE"));
  assert.equal(statement.examples.length,3);
  assert.equal(statement["time-limit"],"2 seconds");
  await bind();
  const snapshot = () => sql(`SELECT jsonb_build_array(
    (SELECT jsonb_agg(r ORDER BY session_id,position) FROM practice_reviews r),
    (SELECT jsonb_agg(r ORDER BY id) FROM practice_review_runs r),
    (SELECT jsonb_agg(r ORDER BY run_id) FROM diagnostic_memory r),
    (SELECT jsonb_agg(r ORDER BY run_id) FROM diagnostic_follow_ups r),
    (SELECT jsonb_agg(r ORDER BY id) FROM practice_timer_segments r),
    (SELECT jsonb_agg(r ORDER BY session_id,position) FROM practice_items r),
    (SELECT jsonb_agg(r ORDER BY problem_id) FROM problem_statement_cache r),
    (SELECT report FROM learning_analytics))`);
  const before=snapshot();
  const prior=await review(4,1);
  assert.ok(prior.history.some(h=>h.preview?.contest===8899));
  await requestAssist(4,{},400);
  await requestAssist(0,{progress:"not allowed"},400);
  await requestAssist(1,{id:"999"},404);
  await requestAssist(1,{problem:123},400);
  await requestAssist(1,{progress:"a".repeat(2401)},400);
  const key="replay-001";
  const a=await requestAssist(1,{key,progress:"slow"});
  assert.deepEqual(await requestAssist(1,{key,progress:"slow"}),a);
  await requestAssist(1,{},409);
  const b=await requestAssist(2,{manual:{...manual,title:"spoiler",tags:["dp"],catalogRationale:"spoiler",code:"spoiler"}});
  const c=await requestAssist(0,{manual});
  await requestAssist(3,{},429);
  assert.equal((await readAssist("4",2)).runs.length,0);
  assert.equal((await api("/api/dashboard")).reviewModel,"deepseek");
  for(const r of [a,b,c]) assert.equal((await finishedAssist(r)).state,"done");
  assert.deepEqual(mock.requests.slice(-3).map(x=>x.solver),[false,false,true]);
  assert.deepEqual(mock.requests.at(-1).material,{statement:manual});
  assert.deepEqual(mock.requests.at(-2).material,{statement:manual});
  const goodSolver=await finishedAssist(c);
  assert.equal(goodSolver.result.verification,"not_run");
  const cutSolver=await finishedAssist(await requestAssist(0,{manual:{...manual,description:"truncated-solver"}}));
  assert.match(cutSolver.error,/截断/);
  assert.ok(cutSolver.stale && cutSolver.result.code);
  assert.ok(!JSON.stringify(cutSolver).includes("synthetic-secret"));
  if(process.argv.includes("--solver-thinking")){
    assert.equal(cutSolver.metrics.reasoning_content_bytes,Buffer.byteLength("synthetic-secret"));
    assert.equal(cutSolver.metrics.reasoning_tokens,4);
    assert.equal(cutSolver.metrics.predicted_ms,120);
    assert.equal(cutSolver.metrics.reasoning_ms,undefined);
    assert.ok(!sql("SELECT metrics::text FROM practice_assist_runs").includes("synthetic-secret"));
  }
  if(process.argv.includes("--solver-trace") || process.argv.includes("--solver-compact")){
    const profile=cutSolver.metrics.profile;
    assert.equal(profile.stage,"value");
    assert.equal(profile.last,"boundaries");
    assert.equal(profile.sizes.boundaries,1600);
    assert.ok(profile.duplicateWindows/profile.windows>0.9);
    assert.equal(goodSolver.metrics.profile.stage,"closed");
  }else assert.equal(cutSolver.metrics.profile,undefined);
  assert.deepEqual(await requestAssist(1,{key,progress:"slow"}),a);
  for(const [progress,reason] of [["cut",/截断/],["blank",/空内容/],["leak",/拦截/],["wrong-type",/字段/]]) {
    const bad=await finishedAssist(await requestAssist(1,{progress}));
    assert.match(bad.error,reason);
    assert.ok(bad.stale && bad.result.question);
  }
  for(const [patch,reason] of [[{description:"no-code"},/code/],[{missingImage:true},/图片/],
    [{description:"interactive problem"},/交互/],[{description:"x".repeat(16000)},/预算/]]) {
    const bad=await finishedAssist(await requestAssist(0,{manual:{...manual,...patch}}));
    assert.match(bad.error,reason);
    assert.ok(bad.stale && bad.result.code);
  }
  assert.equal(snapshot(),before);
  assert.deepEqual((await review(4,1)).history,prior.history);
  assert.equal((await review(4,1)).previousDiagnosis?.summary,prior.previousDiagnosis?.summary);
  const started=await requestAssist(1,{progress:"slow"});
  await waitFor(async()=> (await readAssist()).runs.some(r=>r.id===started.id && r.state==="running"),"claim assist");
  const queued=await requestAssist(3);
  await stopBackend();
  await startBackend();
  for(const job of [started,queued]) assert.match((await finishedAssist(job)).error,/重启/);
  assert.equal((await finishedAssist(await requestAssist(1))).state,"done");
  await unbind();
  assert.equal(sql("SELECT count(*) FROM diagnostic_follow_ups WHERE is_current")!=="0",true);
  console.log("PASS assist local-only, whitelist, queue, failures, recovery and read-only practice invariants");
}

async function checkPracticeAndContests() {
  const group = await api("/api/practice", {});
  assert.equal(group.items.filter(i=>i.focusTopic).length,1);
  assert.equal(group.items[0].contest,8899);
  assert.equal(group.items.length, 4);
  assert.equal(new Set(group.items.map(item => item.contest + item.index)).size, 4);
  const action = (step, position) => api("/api/practice/action", {id: group.id, action: step, position});
  assert.ok((await action("start", 1)).items[0].running);
  await action("start", 1);
  assert.equal(sql(`SELECT count(*) FROM practice_timer_segments WHERE session_id=${group.id} AND item_position=1`), "1");
  await api("/api/practice/action", {id: group.id, action: "acknowledgeReminder", position: 1}, 409);
  sql(`UPDATE practice_timer_segments SET started_at=started_at-interval '30 minutes'
       WHERE session_id=${group.id} AND item_position=1`);
  const paused = (await action("pause", 1)).items[0];
  assert.ok(!paused.running && !paused.skipped && paused.elapsed >= 1800);
  assert.equal((await action("pause", 1)).items[0].elapsed, paused.elapsed);
  assert.ok((await action("acknowledgeReminder", 1)).items[0].reminderAcknowledged);
  const resumed = (await action("start", 1)).items[0];
  assert.ok(resumed.running && resumed.reminderAcknowledged && resumed.elapsed >= paused.elapsed);
  assert.deepEqual((await action("start", 2)).items.map(item => item.running), [false, true, false, false]);
  const skipped = (await action("skip", 2)).items[1];
  assert.ok(skipped.skipped && !skipped.running);
  await action("end");
  await api("/api/practice/action", {id: group.id, action: "start", position: 1}, 409);
  assert.notEqual((await api("/api/practice?id=" + group.id)).end, null);
  const contests = await waitFor(async () => {
    const result = await api("/api/contests");
    return !result.refreshing && result.entries.length ? result : null;
  }, "contest API");
  assert.equal(contests.entries[0].phase, "BEFORE");
  console.log("PASS practice recommendation, timer switching, skipping, archive and contest API");
}

async function checkPlaywrightWorkflow() {
  problemWorkflow = true;
  try {
    sql(`UPDATE profiles SET rating=2800,max_rating=2800 WHERE id=1;
      UPDATE coverage_periods SET target_tags=ARRAY['dp','graphs','dfs and similar','strings','data structures','implementation'];
      INSERT INTO sync_states(profile_id,scope,status,last_success_at) VALUES (1,'catalog','ready',now())
        ON CONFLICT (profile_id,scope) DO UPDATE SET status='ready',last_success_at=excluded.last_success_at;
      INSERT INTO problems(contest_id,problem_index,title,rating,tags,in_catalog)
        SELECT x.contest,x.index,x.title,x.rating,x.tags,true
        FROM jsonb_to_recordset(${escaped(JSON.stringify(algorithmCases))}::jsonb)
          AS x(contest bigint,index text,title text,rating integer,tags text[]);
      INSERT INTO problem_statement_cache(problem_id,sections)
        SELECT id,'{"description":"Isolated workflow fixture","input":"N","output":"Answer","examples":[]}'
        FROM problems WHERE rating>=2500;`);
    await api("/api/sources", {key: "synthetic-source-key", secret: "synthetic-source-secret"}, 202);
    await waitFor(async () => {
      const current = await api("/api/dashboard");
      return current.ready && !current.job.running && current.sync.sources?.status === "ready";
    }, "Playwright workflow fixtures", 35000);
    await require("../mcp/playwright-e2e.cjs").checkProblemWorkflow(
      "http://127.0.0.1:" + webPort, "http://127.0.0.1:" + fixturePort);
  } finally {
    problemWorkflow = false;
  }
}

function prepareLocalFixture() {
  const modelRoot = path.join(scratch, "fake model");
  const shim = path.join(modelRoot, "tools", "llama.cpp", "llama-server.exe");
  const weights = path.join(modelRoot, "data", "models", "Qwen3.5-4B-Q4_K_M.gguf");
  const events = path.join(scratch, "lazy-events.log");
  const source = path.join(scratch, "lazy-shim.cs");
  const script = path.join(scratch, "lazy-child.cjs");
  fs.mkdirSync(path.dirname(shim), { recursive: true });
  fs.mkdirSync(path.dirname(weights), { recursive: true });
  fs.writeFileSync(source, `using System; using System.Diagnostics;
    public static class MockLlama {
      public static int Main(string[] args) {
        string port = args[Array.IndexOf(args, "--port") + 1];
        var info = new ProcessStartInfo(Environment.GetEnvironmentVariable("CF_FIXTURE_NODE"),
          "\\""+Environment.GetEnvironmentVariable("CF_FIXTURE_SCRIPT")+"\\" "+port);
        info.UseShellExecute = false; info.CreateNoWindow = true;
        using(var process = Process.Start(info)) { process.WaitForExit(); return process.ExitCode; }
      }
    }`);
  fs.writeFileSync(script, `const http=require("node:http"),fs=require("node:fs"),log=process.env.CF_FIXTURE_EVENTS;
    fs.appendFileSync(log,"start "+process.pid+"\\n");
    const server=http.createServer(async (q,r)=>{
      let raw=""; for await(const chunk of q) raw+=chunk;
      let body;
      if(q.url==="/health") body={status:"ok"};
      else if(q.url==="/v1/models") body={data:[{id:"qwen-feedback"}]};
      else { if(JSON.parse(raw).model!=="qwen-feedback") process.exit(3);
        fs.appendFileSync(log,"complete "+process.pid+"\\n");
        const budget=JSON.parse(raw).max_tokens;
        const reply=budget===720 ? {status:"insufficient",summary:"Lazy fixture"} :
          budget===384 ? ${JSON.stringify(require("./assist-fixture.cjs").hint)} :
          ${JSON.stringify(require("./assist-fixture.cjs").solution)};
        body={choices:[{finish_reason:"stop",message:{content:JSON.stringify(reply)}}]}; }
      r.writeHead(200,{"Content-Type":"application/json"});r.end(JSON.stringify(body));
    });
    if(process.env.CF_FIXTURE_STALL) setInterval(()=>{},1000);
    else setTimeout(()=>server.listen(Number(process.argv[2]),"127.0.0.1"),700);`);
  exec("powershell.exe", ["-NoProfile", "-Command",
    "Add-Type -Path $env:CF_FIXTURE_SOURCE -OutputAssembly $env:CF_FIXTURE_SHIM -OutputType ConsoleApplication"],
  { env: { ...process.env, CF_FIXTURE_SOURCE: source, CF_FIXTURE_SHIM: shim } });
  return { weights, events, env: { CF_LOCAL_MODEL_ROOT: modelRoot, CF_LOCAL_MODEL_LOG_DIR: scratch,
    CF_FIXTURE_NODE: process.execPath, CF_FIXTURE_SCRIPT: script, CF_FIXTURE_EVENTS: events } };
}

async function checkLazyLocal() {
  await stopBackend();
  assert.equal((await fetch("http://127.0.0.1:" + fixturePort + "/health")).status, 200);
  const { weights, events, env } = prepareLocalFixture();
  await startBackend(lazyPort, env);
  assert.equal(fs.existsSync(events), false);
  await bind();
  await submit(3, 1, "cloud-only");
  await state(3, 1, "insufficient");
  assert.equal(fs.existsSync(events), false);
  await unbind();
  await submit(3, 2, "lazy-save", "save");
  assert.equal(fs.existsSync(events), false);
  await submit(3, 2, "missing-weight");
  assert.match((await state(3, 2, "failed")).result.summary, /权重缺失/);
  assert.equal(fs.existsSync(events), false);
  fs.writeFileSync(weights, "synthetic stub");
  const [hint,solver] = await Promise.all([requestAssist(1),requestAssist(0),
    submit(3, 2, "lazy-first"), submit(3, 4, "lazy-second")]);
  assert.equal((await finishedAssist(hint)).state,"done");
  assert.equal((await finishedAssist(solver)).state,"done");
  await Promise.all([state(3, 2, "insufficient"), state(3, 4, "insufficient")]);
  const entries = fs.readFileSync(events, "utf8").trim().split("\n");
  assert.deepEqual(entries.map(line => line.split(" ")[0]), ["start", "complete", "complete","complete","complete"]);
  const worker = Number(entries[0].split(" ")[1]);
  await stopBackend();
  await waitFor(() => {
    try { process.kill(worker, 0); return false; } catch { return true; }
  }, "owned local model exits with backend");
  assert.equal((await fetch("http://127.0.0.1:" + fixturePort + "/health")).status, 200);
  const conflicting = http.createServer((_, response) => json(response, 404, {}));
  await listen(conflicting, conflictPort);
  try {
    await startBackend(conflictPort, env);
    assert.match((await finishedAssist(await requestAssist(0))).error,/端口被占用/);
    await submit(4, 1, "occupied-port");
    assert.match((await state(4, 1, "failed")).result.summary, /端口被占用/);
  } finally { conflicting.close(); }
  console.log("PASS save-only and cloud-only never spawn Qwen, concurrent local jobs spawn once, and external instances survive");
  if (process.argv.includes("--with-timeout")) {
    await stopBackend();
    await startBackend(timeoutPort, { ...env, CF_FIXTURE_STALL: "1" });
    await submit(4, 2, "startup-timeout");
    assert.match((await state(4, 2, "failed", 75000)).result.summary, /加载超时/);
    const startupEvents = fs.readFileSync(events, "utf8").trim().split("\n");
    const timedOutWorker = Number(startupEvents.at(-1).split(" ")[1]);
    assert.match(startupEvents.at(-1), /^start /);
    await waitFor(() => {
      try { process.kill(timedOutWorker, 0); return false; } catch { return true; }
    }, "timed-out model is cleaned up");
    console.log("PASS local startup timeout releases the processes it started");
  }
}

async function run() {
  try {
    [webPort, dbPort, fixturePort, lazyPort, conflictPort, timeoutPort] = await allocatePorts(6);
    exec(pg("initdb.exe"), ["-D", pgData, "-U", "cf_guide", "--auth=trust", "--locale=C", "--encoding=UTF8"]);
    exec(pg("pg_ctl.exe"), ["-D", pgData, "-l", path.join(scratch, "postgres.log"), "-o", "-h 127.0.0.1 -p " + dbPort,
      "-w", "-t", "20", "start"], { stdio: "ignore", timeout: 25000 });
    postgresStarted = true;
    migrate();
    seed();
    checkAnalytics();
    await listen(fixture, fixturePort);
    console.log("Isolated model test database and loopback fixture ready");
    if (process.argv.includes("--assist-timeout")) {
      await startBackend();
      const run=await requestAssist(1,{progress:"timeout"});
      await waitFor(async()=> (await readAssist()).runs.some(r=>r.state==="running"),"slow assist");
      await submit(1,1,"while busy","save");
      assert.equal((await review(1,1)).reflection,"while busy");
      assert.match((await finishedAssist(run,"4",1,70000)).error,/超时/);
      console.log("PASS real HTTP timeout against delayed fixture and independent note save");
      return;
    }
    const holdout = process.argv.includes("--holdout-real");
    const probe = process.argv.includes("--thinking-probe");
    if (holdout || probe || process.argv.includes("--eval-real") || process.argv.includes("--eval-mock")) {
      const real = holdout || probe || process.argv.includes("--eval-real");
      if (real && exec("powershell.exe", ["-NoProfile","-Command",
        "if (Get-Process -Name llama-server,cf_guide -ErrorAction SilentlyContinue) { 'busy' }"]) === "busy")
        throw Error("检测到工作台或 llama-server 正在运行，请退出后再运行独立评测");
      await startBackend(real ? lazyPort : fixturePort, real ?
        {CF_LOCAL_MODEL_ROOT:root,CF_LOCAL_MODEL_LOG_DIR:scratch} : {});
      if (probe) await (await import("./holdout/probe.mjs")).probe({root,api,waitFor,binary});
      else if (holdout) await require("./holdout/generate.cjs")({root,api,waitFor,binary});
      else await require("./evaluate.cjs")({real,root,api,sql,escaped,waitFor,submit,review});
      return;
    }
    if (process.argv.includes("--e2e-only")) {
      await startBackend();
      await checkPlaywrightWorkflow();
      return;
    }
    const onlyBrowser = process.argv.includes("--browser-only");
    if (onlyBrowser) {
      await startBackend();
    } else {
      await checkRouting();
      await checkRecovery();
      await checkFullHistory();
    }
    await checkAcceptedSource();
    if (!onlyBrowser) {
      await checkRepairs();
      await checkAssist();
    }
    if (onlyBrowser || process.argv.includes("--browser")) {
      await require("../mcp/browser-check.cjs")(webPort, scratch, firstSource, !onlyBrowser);
    }
    if (!onlyBrowser) {
      await checkPracticeAndContests();
      if (process.argv.includes("--playwright-e2e")) await checkPlaywrightWorkflow();
      await checkLazyLocal();
    }
  } catch (error) {
    console.error("Fixture data:", scratch, "\n", backendLog?.slice(-4000));
    throw error;
  } finally {
    if (blocker) blocker.stdin.end("ROLLBACK;\n");
    await stopBackend();
    fixture.close();
    fixture.closeAllConnections?.();
    if (postgresStarted) exec(pg("pg_ctl.exe"), ["-D", pgData, "-w", "-t", "20", "-m", "fast", "stop"]);
    if (process.argv.includes("--cleanup")) {
      const resolved = fs.realpathSync(scratch);
      if (path.dirname(resolved) === fs.realpathSync(path.join(root, "build")) &&
          path.basename(resolved).startsWith("review-model-flow-")) {
        fs.rmSync(resolved, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
      }
    }
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
