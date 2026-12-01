// Run on Windows after building the backend. All credentials and model replies here are synthetic.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");

const root = path.resolve(__dirname, "..");
const scratch = fs.mkdtempSync(path.join(root, "build", "review-model-flow-"));
const pgData = path.join(scratch, "postgres");
const [webPort, dbPort, fixturePort, lazyPort, conflictPort, timeoutPort] = [19790, 19791, 19792, 19794, 19795, 19796];
const pg = (...parts) => path.join(root, "tools", "postgresql", "bin", ...parts);
const connection = ["-X", "-w", "-qAt", "-h", "127.0.0.1", "-p", dbPort, "-U", "cf_guide", "-d", "postgres",
  "-v", "ON_ERROR_STOP=1"];
const exec = (program, args, options = {}) =>
  execFileSync(program, args.map(String), { cwd: root, windowsHide: true, encoding: "utf8", ...options })?.trim() ?? "";
const sql = query => exec(pg("psql.exe"), [...connection, "-c", "SET client_min_messages TO WARNING", "-c", query]);
const migrate = () => exec(pg("psql.exe"), [...connection, "-c", "SET client_min_messages TO WARNING", "-f", path.join(root, "schema.sql")]);
const [binaryArg, webRootArg] = process.argv.slice(2).filter(argument => argument !== "--with-timeout");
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

const json = (response, code, body) => {
  response.writeHead(code, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
};
const fixture = http.createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url, "http://localhost");
    if (pathname === "/health") return json(response, 200, { status: "ok" });
    if (pathname === "/v1/models") return json(response, 200, { data: [{ id: "qwen-feedback" }] });
    if (pathname === "/models") {
      assert.equal(request.headers.authorization, "Bearer " + mockKey);
      return json(response, 200, { data: [{ id: "deepseek-flash" }] });
    }
    if (pathname === "/problemset/problem/8833/A") {
      calls.push({ source: "statement", id: "blocked-before-send" });
      await held.get("blocked-before-send");
      return json(response, 404, {});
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
      assert.equal(body.chat_template_kwargs.enable_thinking, false);
    }
    const material = JSON.parse(body.messages[1].content);
    const id = material.userReport.reflection;
    calls.push({ source: cloud ? "deepseek" : "local", id, answers: material.userReport.answers });
    if (held.has(id)) await held.get(id);
    if (["full-history", "partial-history", "invalid-history-ref", "missing-history-ref"].includes(id)) {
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
      }[id];
      return json(response, 200, { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        status: "diagnosis", topic: "", issueKey: "none", evidenceRefs,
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
    console.error(error);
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
  blocker = spawn(pg("psql.exe"), connection.map(String), { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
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
  await unbind();
  console.log("PASS both models receive the complete first source and patches through the first AC; review still shows the full history");
  console.log("PASS valid one-sided references are accepted and missing or unknown references have distinct messages");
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
        body={choices:[{message:{content:'{"status":"insufficient","summary":"Lazy fixture"}'}}]}; }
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
  await Promise.all([submit(3, 2, "lazy-first"), submit(3, 4, "lazy-second")]);
  await Promise.all([state(3, 2, "insufficient"), state(3, 4, "insufficient")]);
  const entries = fs.readFileSync(events, "utf8").trim().split("\n");
  assert.deepEqual(entries.map(line => line.split(" ")[0]), ["start", "complete", "complete"]);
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
    exec(pg("initdb.exe"), ["-D", pgData, "-U", "cf_guide", "--auth=trust", "--locale=C", "--encoding=UTF8"]);
    exec(pg("pg_ctl.exe"), ["-D", pgData, "-l", path.join(scratch, "postgres.log"), "-o", "-h 127.0.0.1 -p " + dbPort,
      "-w", "-t", "20", "start"], { stdio: "ignore", timeout: 25000 });
    postgresStarted = true;
    migrate();
    seed();
    await listen(fixture, fixturePort);
    console.log("Isolated model test database and loopback fixture ready");
    await checkRouting();
    await checkRecovery();
    await checkFullHistory();
    await checkAcceptedSource();
    await checkLazyLocal();
  } catch (error) {
    console.error("Fixture data:", scratch, "\n", backendLog?.slice(-4000));
    throw error;
  } finally {
    if (blocker) blocker.stdin.end("ROLLBACK;\n");
    await stopBackend();
    fixture.close();
    fixture.closeAllConnections?.();
    if (postgresStarted) exec(pg("pg_ctl.exe"), ["-D", pgData, "-w", "-t", "20", "-m", "fast", "stop"]);
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
