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
    const assist = card.locator(".assist");
    const second = practice.locator("article.problem").nth(1);
    await card.getByText("做题复盘",{exact:true}).click();
    const draft = card.getByRole("textbox",{name:"这道题的想法"});
    await draft.fill("未保存的复盘草稿");
    await assist.getByText("补充进度或手动题面").click();
    await assist.getByRole("textbox",{name:/我想到哪了/}).fill("刚读题");
    const levels=[];
    project.on("request", req => {
      if (req.method()==="POST" && req.url()===app+"/api/assist") levels.push(req.postDataJSON().level);
    });
    await assist.getByRole("button",{name:/给我提示/}).press("Enter");
    for(let n=1;n<=3;n++){
      if(n>1) await assist.getByRole("button",{name:/再提示一点/}).click();
      await assist.getByText("自测",{exact:true}).nth(n-1).waitFor({timeout:8000});
      assert.deepEqual(levels,[1,2,3].slice(0,n));
    }
    assert.equal(await assist.locator("pre").count(),0);
    await assist.getByRole("button",{name:/查看完整题解/}).click();
    await assist.getByText("模型题解 · 未运行").waitFor({timeout:8000});
    await assist.getByText("展开代码").click();
    await project.bringToFront();
    // Keep the host clipboard intact while checking the exact payload.
    await project.evaluate(()=>Object.defineProperty(navigator,"clipboard",{value:{
      writeText:async text=>{window.copiedText=text;},readText:async()=>window.copiedText
    }}));
    await assist.getByRole("button",{name:/复制 GNU/}).click();
    await assist.getByText("已复制",{exact:true}).waitFor({timeout:4000});
    assert.equal(await project.evaluate(()=>navigator.clipboard.readText()),await assist.locator("code").textContent());
    await project.setViewportSize({width:375,height:850});
    assert.ok(await project.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"long solution overflow");
    await project.setViewportSize({width:1366,height:900});
    await second.getByRole("button",{name:/给我提示/}).click();
    await second.getByText("自测",{exact:true}).waitFor();
    assert.equal(await draft.inputValue(),"未保存的复盘草稿");
    assert.equal(await card.locator(".time").innerText(),pausedElapsed);
    await project.reload();
    await assist.getByText("自测",{exact:true}).nth(2).waitFor();
    assert.equal(await second.getByText("自测",{exact:true}).count(),1);
    assert.deepEqual(levels,[1,2,3,0,1]);
    console.log("PASS three explicit levels, isolated drafts, per-item recovery, keyboard, copy and mobile code");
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
    const report = project.waitForResponse(app + "/api/analytics");
    await project.getByRole("button", {name:"学习分析"}).click();
    const stats = await (await report).json();
    await project.locator(".analytics").waitFor({timeout: 5000});
    assert.ok(stats.total >= 1 && stats.solved >= 1 && stats.timed >= 1);
    assert.equal(await project.locator(".metrics strong").first().innerText(), String(stats.total));
    assert.equal(await project.locator(".skill-report tbody tr").count(), 9);
    assert.equal(await project.locator(".heat-grid button").count(), 30);
    for (const name of ["Rating", "每周刷题", "首次 AC 率", "平均耗时"]) {
      await project.locator(".trend-tabs").getByText(name,{exact:true}).click();
      if (name !== "Rating") await project.locator(".trend svg").waitFor({timeout: 3000});
    }
    for (const width of [1366,390]) {
      await project.setViewportSize({width,height:900});
      assert.ok(await project.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "analytics layout overflow " + width);
    }
    console.log("PASS learning analytics overview, radar table, weekly trends, heatmap and mobile layout");
  } finally {
    await browser.close();
  }
}};
