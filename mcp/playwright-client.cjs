const {spawn} = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {createInterface} = require("node:readline");
const {setTimeout: sleep} = require("node:timers/promises");

module.exports = async function connectPlaywright() {
  const cli = path.join(path.dirname(require.resolve("@playwright/mcp/package.json")), "cli.js");
  const tempRoot = fs.realpathSync(os.tmpdir());
  const output = fs.mkdtempSync(path.join(tempRoot, "cf-playwright-mcp-"));
  const child = spawn(process.execPath, [cli, "--browser", "msedge", "--headless", "--isolated", "--ignore-roots",
    "--no-webmcp", "--snapshot-mode", "none", "--output-dir", output],
    {windowsHide: true, stdio: ["pipe", "pipe", "pipe"]});
  let id = 0;
  const waiting = new Map();
  const exited = new Promise(resolve => {
    const finish = reason => {
      for (const waiter of waiting.values()) waiter.reject(new Error(reason));
      resolve();
    };
    child.once("error", error => finish(error.message));
    child.once("exit", code => finish(`Playwright MCP exited (${code})`));
  });
  child.stderr.resume();
  child.stdin.on("error", () => {});
  createInterface({input: child.stdout}).on("line", line => {
    const message = JSON.parse(line);
    const waiter = waiting.get(message.id);
    if (message.error) waiter?.reject(new Error(message.error.message));
    else waiter?.resolve(message.result);
  });
  const send = data => child.stdin.write(JSON.stringify({jsonrpc: "2.0", ...data}) + "\n");
  async function request(method, params) {
    const requestId = ++id;
    let timeout;
    try {
      return await new Promise((resolve, reject) => {
        waiting.set(requestId, {resolve, reject});
        timeout = setTimeout(() => reject(new Error(method + " timed out")), 75000);
        send({id: requestId, method, params});
      });
    } finally {
      clearTimeout(timeout);
      waiting.delete(requestId);
    }
  }
  async function close() {
    child.stdin.end();
    await Promise.race([exited, sleep(4000, null, {ref: false})]);
    if (child.exitCode === null && child.pid) {
      child.kill();
      await Promise.race([exited, sleep(1000, null, {ref: false})]);
    }
    const resolved = fs.realpathSync(output);
    if (path.dirname(resolved) === tempRoot && path.basename(resolved).startsWith("cf-playwright-mcp-")) {
      fs.rmSync(resolved, {recursive: true, force: true, maxRetries: 4, retryDelay: 100});
    }
  }
  try {
    await request("initialize", {protocolVersion: "2024-11-05", capabilities: {},
      clientInfo: {name: "cf-live-acceptance", version: "1.0.0"}});
    send({method: "notifications/initialized"});
  } catch (error) {
    await close();
    throw error;
  }
  const call = async (name, args = {}) => {
    const result = await request("tools/call", {name, arguments: args});
    const output = (result.content ?? []).map(item => item.text ?? "").join("\n");
    if (result.isError) throw new Error(output.slice(0, 500));
    return output;
  };
  return {
    call,
    async evaluate(fn) {
      const output = await call("browser_evaluate", {function: fn});
      const result = output.split("### Result\n")[1]?.split(/\n### /)[0];
      if (result === undefined) throw new Error("Playwright MCP did not return an evaluation result");
      return JSON.parse(result.trim());
    },
    async close() {
      try { await call("browser_close"); } finally { await close(); }
    },
  };
};
