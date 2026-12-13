const assert = require("node:assert/strict");
const {setTimeout: sleep} = require("node:timers/promises");
const {chromium} = require("playwright");
const cases = require("./codeforces-cases.json");

const feedback = "自动回归：初稿没有核对边界，改完后先检查最小输入。";
const official = "https://codeforces.com";

module.exports = {feedback, async checkProblemWorkflow(app, fixture) {
  const browser = await chromium.launch({channel: "msedge", headless: true});
  try {
    const context = await browser.newContext({serviceWorkers: "block"});
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === app) return route.continue();
      const match = /^\/problemset\/problem\/(\d+)\/([A-Z0-9]+)$/.exec(url.pathname);
      const problem = match && cases.find(item => item.contest === Number(match[1]) && item.index === match[2]);
      if (url.origin !== official || !problem) return route.abort("blockedbyclient");
      if (request.method() === "POST") {
        const submission = await fetch(fixture + "/_e2e/submit", {
          method: "POST", headers: {"Content-Type": "application/json"},
          body: JSON.stringify({contest: problem.contest, index: problem.index, code: request.postData()}),
          signal: AbortSignal.timeout(5000),
        });
        const {verdict} = await submission.json();
        return route.fulfill({status: submission.status, contentType: "text/html",
          body: `<!doctype html><p role="status">${verdict}</p><form method="post"><textarea aria-label="Source code" name="code"></textarea><button>Submit</button></form>`});
      }
      return route.fulfill({contentType: "text/html", body: `<!doctype html><h1>${problem.contest}${problem.index}</h1>
        <form method="post"><textarea aria-label="Source code" name="code"></textarea><button>Submit</button></form>`});
    });
    const project = await context.newPage();
    let dashboardReads = 0;
    await project.route(app + "/api/dashboard", async route => {
      if (++dashboardReads === 1) await sleep(3900);
      await route.continue();
    });
    await project.goto(app);
    await project.getByRole("button", {name: "开始刷题"}).waitFor({timeout: 10000});
    assert.equal(dashboardReads, 1, "slow dashboard reads must not overlap");
    await project.unroute(app + "/api/dashboard");
    console.log("PASS slow dashboard response survives a full polling interval");
    await project.getByRole("button", {name: "开始刷题"}).click();
    const practice = project.getByRole("region", {name: "练习题目"});
    await practice.getByRole("heading", {name: "当前练习"}).waitFor();
    const card = practice.locator("article.problem").first();
    const pause = card.getByRole("button", {name: "暂停", exact: true});
    assert.equal(await pause.isDisabled(), true);
    const link = card.getByRole("link").first();
    const href = await link.getAttribute("href");
    assert.ok(cases.some(item => href === `${official}/problemset/problem/${item.contest}/${item.index}`));
    const [judge] = await Promise.all([project.waitForEvent("popup"), link.click()]);
    await judge.waitForURL(href);
    await card.locator(".time.running").waitFor();
    // The app attributes submissions strictly after the recommendation second.
    await card.locator(".time.running").filter({hasNotText: /^00:00:00$/}).waitFor();
    await pause.click();
    await card.locator(".time.running").waitFor({state: "detached"});
    assert.equal(await pause.isDisabled(), true);
    assert.equal(await card.getByText("已跳过", {exact: true}).count(), 0);
    const pausedElapsed = await card.locator(".time").innerText();
    await sleep(1100);
    assert.equal(await card.locator(".time").innerText(), pausedElapsed);
    const [resumed] = await Promise.all([project.waitForEvent("popup"), link.click()]);
    await resumed.waitForURL(href);
    await resumed.close();
    await card.locator(".time.running").waitFor();
    console.log("PASS Playwright pauses the timer and resumes it from the problem link");

    for (const [attempt, code, verdict] of [
      [1, "int answer = 0;", "WRONG_ANSWER"], [2, "int answer = 1;", "OK"],
    ]) {
      await judge.getByRole("textbox", {name: "Source code"}).fill(code);
      await judge.getByRole("button", {name: "Submit"}).click();
      await judge.getByRole("status").filter({hasText: new RegExp("^" + verdict + "$")}).waitFor();
      await project.getByRole("button", {name: "同步 Codeforces", exact: true}).click({timeout: 35000});
      await card.getByText(`${attempt} 次提交`, {exact: true}).waitFor({timeout: 35000});
      if (verdict === "WRONG_ANSWER") assert.equal(await card.locator(".time.running").count(), 1);
    }
    await card.getByText("AC", {exact: true}).waitFor();
    await card.locator(".time.running").waitFor({state: "detached"});
    const elapsed = await card.locator(".time").innerText();
    assert.notEqual(elapsed, "00:00:00");
    await project.route(app + "/api/review?*", route =>
      route.fulfill({status: 503, contentType: "text/html", body: "Unavailable"}), {times: 1});
    await card.getByText("做题复盘", {exact: true}).click();
    await card.getByRole("alert").filter({hasText: "HTTP 503"}).waitFor({timeout: 5000});
    await card.getByRole("button", {name: "重试", exact: true}).click();
    await card.getByRole("textbox", {name: "这道题的想法"}).fill(feedback);
    console.log("PASS failed review read can be retried without reloading the page");
    await card.getByRole("button", {name: "保存并分析", exact: true}).click();
    await card.locator(".review-decision").getByText("诊断", {exact: true}).waitFor({timeout: 45000});
    await card.getByText(/本次复盘实际使用的模型.*Qwen/).waitFor();
    assert.equal(await card.locator(".time").innerText(), elapsed);
    console.log("PASS Playwright end-to-end: problem link, mock WA/AC, sync, timer, feedback and local review");
  } finally {
    await browser.close();
  }
}};
