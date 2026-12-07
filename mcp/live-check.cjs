const assert = require("node:assert/strict");
const {parseArgs} = require("node:util");
const {setTimeout: sleep} = require("node:timers/promises");
const connectPlaywright = require("./playwright-client.cjs");

const options = parseArgs({options: {
  url: {type: "string", default: "http://127.0.0.1:9080"},
  contest: {type: "string"},
  index: {type: "string"},
  sync: {type: "boolean"},
  review: {type: "boolean"},
}}).values;
const app = new URL(options.url);
assert.ok(app.protocol === "http:" && ["127.0.0.1", "localhost"].includes(app.hostname) &&
  !app.username && !app.password && app.pathname === "/" && !app.search && !app.hash, "Use the local project URL");
assert.match(options.contest ?? "", /^[1-9]\d{0,8}$/, "Pass --contest followed by the contest number");
assert.match(options.index ?? "", /^[A-Z][A-Z0-9]{0,5}$/, "Pass --index followed by the problem index");
const contest = Number(options.contest);
const index = options.index;
const official = "https://codeforces.com";
const problemPage = `${official}/problemset/problem/${contest}/${index}`;

async function read(route) {
  const response = await fetch(app.origin + route, {signal: AbortSignal.timeout(10000)});
  if (!response.ok) throw new Error(`Project returned HTTP ${response.status} for ${route}`);
  return response.json();
}

async function until(probe, label, timeout = 15000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await probe();
    if (result) return result;
    await sleep(300);
  } while (Date.now() < deadline);
  throw new Error("Timed out waiting for " + label);
}

async function run() {
  const dashboard = await read("/api/dashboard");
  const handle = dashboard.profile?.handle;
  assert.match(handle ?? "", /^[A-Za-z0-9_.-]{1,30}$/, "Bind a Codeforces user in the project first");
  const matches = item => item.contest === contest && item.index === index;
  let group = dashboard.session;
  let archiveIndex = -1;
  if (!group?.items.some(matches)) {
    for (let i = 0; i < dashboard.history.length; ++i) {
      const candidate = await read("/api/practice?id=" + encodeURIComponent(dashboard.history[i].id));
      if (candidate.items.some(matches)) { group = candidate; archiveIndex = i; break; }
    }
  }
  const item = group?.items.find(matches);
  assert.ok(item && item.attempts > 0 && item.acceptedAt !== null, "Choose an already accepted problem in this workspace");
  const reviewUrl = `/api/review?id=${encodeURIComponent(group.id)}&position=${item.position}`;
  const previous = await read(reviewUrl);
  const browser = await connectPlaywright();
  const link = `.problem-head a[href="${problemPage}"]`;
  const card = `article.problem:has(${link})`;
  const click = (target, element) => browser.call("browser_click", {target, element});
  try {
    await browser.call("browser_navigate", {url: app.origin});
    await browser.call("browser_wait_for", {text: "同步 Codeforces"});
    if (archiveIndex >= 0) {
      await click('nav button:has-text("历史记录")', "历史记录");
      await click(`.record-button >> nth=${archiveIndex}`, "包含指定题目的历史练习");
    }
    await click(link, `${contest}${index} 题目链接`);
    await until(async () => /^- 1:/m.test(await browser.call("browser_tabs", {action: "list"})),
      "a new tab from the Codeforces link");
    await browser.call("browser_tabs", {action: "select", index: 1});
    const officialPage = await browser.evaluate(`() => ({
      url: location.origin + location.pathname,
      statement: Boolean(document.querySelector(".problem-statement")),
      challenge: /just a moment|verify you are human|enable javascript and cookies/i.test(document.title + document.body.innerText.slice(0, 300)),
    })`);
    console.log("Official problem page:", JSON.stringify(officialPage));

    const officialApi = new URL(official + "/api/contest.status");
    officialApi.search = new URLSearchParams({contestId: String(contest), handle, from: "1", count: "100"});
    const pick = body => {
      if (body.status !== "OK") throw new Error("Codeforces API did not return OK");
      return body.result.filter(x => x.problem.index === index &&
        x.author.members.some(m => m.handle.toLowerCase() === handle.toLowerCase()))
        .map(x => ({id: String(x.id), verdict: x.verdict, time: x.creationTimeSeconds}));
    };
    let records;
    try {
      await browser.call("browser_tabs", {action: "new", url: officialApi.href});
      records = await browser.evaluate(`() => {
        const index = ${JSON.stringify(index)}, handle = ${JSON.stringify(handle)};
        return (${pick})(JSON.parse(document.body.innerText));
      }`);
    } catch (error) {
      const response = await fetch(officialApi, {signal: AbortSignal.timeout(15000)});
      if (!response.ok) throw new Error("Codeforces API returned HTTP " + response.status);
      records = pick(await response.json());
      console.log("Verified verdicts against the public Codeforces API outside the browser.");
    }
    assert.ok(records.length, "Codeforces did not return submissions for this user and problem");
    const range = records.filter(row => row.time > Math.floor(group.start) &&
      (group.end === null || row.time <= group.end))
      .sort((a, b) => a.time - b.time || Number(a.id) - Number(b.id));
    const accepted = range.findIndex(row => row.verdict === "OK");
    assert.ok(accepted >= 0, "Codeforces did not return an AC in the practice window");
    const attempts = range.slice(0, accepted + 1);

    await browser.call("browser_tabs", {action: "select", index: 0});
    if (options.sync) {
      await until(async () => !(await read("/api/dashboard")).job.running, "the current synchronization", 90000);
      const started = (await read("/api/dashboard")).sync.submissions?.success ?? 0;
      await click('button:text-is("同步 Codeforces")', "同步 Codeforces");
      const synced = await until(async () => {
        const current = await read("/api/dashboard");
        const status = current.sync.submissions;
        if (current.job.running) return;
        if (current.job.error || status?.status === "failed") {
          throw new Error("Synchronization failed: " + (current.job.error || status.error));
        }
        return status?.success > started && current;
      }, "a fresh submission synchronization", 120000);
      console.log("Fresh synchronization:", synced.sync.submissions.status, "at", synced.sync.submissions.success);
    }
    const freshGroup = await read("/api/practice?id=" + encodeURIComponent(group.id));
    const local = freshGroup.items.find(matches);
    assert.equal(local.attempts, attempts.length);
    assert.equal(local.acceptedAt, attempts.at(-1).time);
    assert.equal(local.running, false);
    const currentReview = await read(reviewUrl);
    const available = currentReview.perception?.truth?.submissions?.timeline ??
      (await read("/api/dashboard")).submissions.filter(matches);
    const localVerdicts = new Map(available.map(row => [row.id, row.verdict]));
    const matched = attempts.filter(row => localVerdicts.has(row.id));
    for (const row of matched) assert.equal(localVerdicts.get(row.id), row.verdict);
    const ui = await browser.evaluate(`() => {
      const card = document.querySelector(${JSON.stringify(card)});
      return {ac: card?.querySelector(".pill.ac")?.textContent, elapsed: card?.querySelector(".time")?.textContent};
    }`);
    await sleep(1300);
    const after = (await read("/api/practice?id=" + encodeURIComponent(group.id))).items.find(matches);
    assert.equal(after.elapsed, local.elapsed);
    assert.equal(ui.ac, "AC");
    const renderedSeconds = ui.elapsed.split(":").reduce((total, part) => total * 60 + Number(part), 0);
    assert.equal(renderedSeconds, local.elapsed);
    console.log("Verified Codeforces verdicts, local AC and paused timer:", JSON.stringify({
      verdicts: attempts.map(row => [row.id, row.verdict]), matchedSubmissionIds: matched.length, elapsed: ui.elapsed,
    }));

    await click(`${card} details.review > summary`, "做题复盘");
    await browser.call("browser_wait_for", {text: "新复盘将使用的模型"});
    if (options.review) {
      const setting = await read("/api/dashboard");
      await click(`${card} button:text-is("保存并分析")`, "保存并分析");
      let observedRun = false;
      const completed = await until(async () => {
        const current = await read(reviewUrl);
        observedRun ||= ["queued", "running"].includes(current.state);
        if (["queued", "running"].includes(current.state)) return;
        return (observedRun || JSON.stringify(current.result) !== JSON.stringify(previous.result)) && current;
      }, "a newly triggered review", 150000);
      assert.equal(completed.model?.source, setting.reviewModel);
      assert.equal(completed.model?.name, setting.reviewModelName);
      console.log("New review used:", completed.model.source, completed.model.name, "→", completed.state);
      assert.ok(["diagnosis", "question", "insufficient"].includes(completed.state), completed.result?.summary);
      await browser.call("browser_wait_for", {text: "本次复盘实际使用的模型"});
    } else {
      console.log("Saved review model:", previous.model?.source ?? "unrecorded", previous.model?.name ?? "");
    }
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
