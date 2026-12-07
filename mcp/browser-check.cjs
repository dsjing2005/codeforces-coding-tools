const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");

async function waitFor(probe, description) {
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    const value = await probe();
    if (value) return value;
    await sleep(100);
  }
  throw Error("Browser check timed out: " + description);
}

async function openProtocol(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.close();
      reject(Error("Edge DevTools connection timed out"));
    }, 5000);
    socket.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, {once: true});
    socket.addEventListener("error", () => {
      clearTimeout(timeout);
      reject(Error("Could not connect to Edge DevTools"));
    }, {once: true});
  });
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    const request = pending.get(message.id);
    if (!request) return;
    clearTimeout(request.timeout);
    pending.delete(message.id);
    if (message.error) request.reject(Error(message.error.message));
    else request.resolve(message.result);
  });
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(Error(method + " timed out"));
    }, 5000);
    pending.set(id, {resolve, reject, timeout});
    socket.send(JSON.stringify({id, method, params}));
  });
  return {
    send,
    async evaluate(expression) {
      const response = await send("Runtime.evaluate", {expression, returnByValue: true});
      if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description ?? "Page script failed");
      return response.result.value;
    },
    close() { socket.close(); },
  };
}

module.exports = async function checkBrowser(webPort, scratch, expectedSource, checkRetry) {
  const executable = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles]
    .filter(Boolean).map(directory => path.join(directory, "Microsoft", "Edge", "Application", "msedge.exe"))
    .find(candidate => fs.existsSync(candidate));
  if (!executable) throw Error("Microsoft Edge is required for the browser check");
  const profile = path.join(scratch, "edge-profile");
  fs.mkdirSync(profile);
  const edge = spawn(executable, [
    "--headless=new", "--disable-background-networking", "--disable-component-update", "--no-first-run",
    "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", "--user-data-dir=" + profile, "about:blank",
  ], {windowsHide: true, stdio: "ignore"});
  const exited = new Promise(resolve => {
    edge.once("exit", resolve);
    edge.once("error", resolve);
  });
  let protocol;
  try {
    const portFile = path.join(profile, "DevToolsActivePort");
    const target = await waitFor(async () => {
      if (edge.exitCode !== null || !edge.pid) throw Error("Edge exited before DevTools was ready");
      if (!fs.existsSync(portFile)) return;
      const port = Number(fs.readFileSync(portFile, "utf8").split(/\r?\n/)[0]);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) return;
      const response = await fetch("http://127.0.0.1:" + port + "/json/list",
        {signal: AbortSignal.timeout(1500)}).catch(() => null);
      if (response?.ok) return (await response.json()).find(item => item.type === "page");
    }, "isolated Edge session");
    protocol = await openProtocol(target.webSocketDebuggerUrl);
    const page = await protocol.send("Page.navigate", {url: "http://127.0.0.1:" + webPort});
    if (page.errorText) throw Error("Could not load the local preview: " + page.errorText);
    const card = `[...document.querySelectorAll("article.problem")].find(card => card.textContent.includes("8842A"))`;
    await waitFor(() => protocol.evaluate(`Boolean((${card})?.querySelector(".review > summary"))`), "practice card");
    await protocol.evaluate(`(${card}).querySelector(".review > summary").click()`);
    await waitFor(() => protocol.evaluate(`Boolean((${card})?.querySelector(".review-materials > summary"))`), "review materials");
    await protocol.evaluate(`(${card}).querySelector(".review-materials > summary").click()`);
    const source = `[...(${card}).querySelectorAll("summary")].find(el => el.textContent.includes("通过版本 #980001"))`;
    const label = await protocol.evaluate(`(${source})?.textContent`);
    assert.equal(label, "通过版本 #980001 的源码");
    await protocol.evaluate(`(${source}).click()`);
    const code = await waitFor(() => protocol.evaluate(`(${source})?.parentElement.querySelector("pre code")?.textContent`),
      "complete accepted source");
    assert.equal(code, expectedSource);
    console.log("PASS isolated Edge opens review materials and renders the complete accepted source");
    if (checkRetry) {
      const earlier = `[...document.querySelectorAll("article.problem")].find(card => card.textContent.includes("8841A"))`;
      await protocol.evaluate(`(${earlier}).querySelector(".review > summary").click()`);
      const diagnostic = await waitFor(() => protocol.evaluate(`(${earlier}).querySelector(".review-decision")?.textContent`),
        "previous diagnosis");
      assert.match(diagnostic, /上次诊断/);
      const notices = await protocol.evaluate(`(${earlier}).querySelector(".review .notice")?.textContent`);
      assert.match(notices, /字段格式有误/);
      console.log("PASS isolated Edge shows the retry error alongside the previous diagnosis");
    }
  } finally {
    protocol?.close();
    if (edge.exitCode === null && edge.pid) edge.kill();
    await Promise.race([exited, sleep(3000, null, { ref: false })]);
  }
};
