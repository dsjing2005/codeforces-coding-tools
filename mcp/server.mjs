import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const protocols = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const tool = {
  name: "check_runtime",
  description: "Build and test the local Codeforces project in a temporary database with simulated upstream APIs. Browser checks use a disposable headless Edge profile. Returns pass/fail and the test output.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      suite: {type: "string", enum: ["api", "browser", "e2e", "all"], default: "all"},
      rebuild: {type: "boolean", default: true},
    },
  },
};

function run(program, args) {
  return new Promise(resolve => {
    const env = {...process.env};
    for (const key of ["PGPASSWORD", "PGPASSFILE", "CF_API_ORIGIN", "CF_DEEPSEEK_TEST_PORT",
      "CF_LOCAL_MODEL_ROOT", "CF_LOCAL_MODEL_LOG_DIR"]) delete env[key];
    const child = spawn(program, args, {cwd: root, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"]});
    let log = "";
    const append = chunk => { log = (log + chunk).slice(-24000); };
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", append);
    }
    child.on("error", error => append(error.message + "\n"));
    child.on("close", (code, signal) => resolve({ok: code === 0, exitCode: code, signal, output: log.trim()}));
  });
}

let busy = false;
async function checkRuntime({suite = "all", rebuild = true}) {
  if (process.platform !== "win32") return {passed: false, message: "This project requires Windows.", steps: []};
  if (busy) return {passed: false, message: "An isolated check is already in progress.", steps: []};
  busy = true;
  const steps = [];
  const buildRoot = path.join(root, "build");
  let outputDir;
  try {
    if (rebuild) {
      if (!existsSync(path.join(root, "frontend", "node_modules", ".bin", "vite.cmd"))) {
        return {passed: false, message: "Install the project build dependencies before running MCP checks.", steps};
      }
      mkdirSync(buildRoot, {recursive: true});
      outputDir = mkdtempSync(path.join(buildRoot, "mcp-runtime-"));
      const build = await run("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
        path.join(root, "scripts", "Build.ps1"), "-OutputDir", outputDir]);
      steps.push({name: "build", ...build});
      if (!build.ok) return {passed: false, message: "The project build failed.", steps};
    }
    const flags = {api: [], browser: ["--browser-only"], e2e: ["--e2e-only"],
      all: ["--browser", "--playwright-e2e"]}[suite];
    const buildPaths = outputDir ? [path.join(outputDir, "backend", "Release", "cf_guide.exe"),
      path.join(outputDir, "frontend")] : [];
    const tests = await run(process.execPath, [path.join(root, "tests", "review-model-flow.cjs"),
      ...buildPaths, "--cleanup", ...flags]);
    steps.push({name: suite, ...tests});
    return {passed: tests.ok, message: tests.ok ? "Runtime checks passed." : "Runtime checks failed.", steps};
  } finally {
    busy = false;
    if (outputDir && existsSync(outputDir)) {
      const resolved = realpathSync(outputDir);
      if (path.dirname(resolved) === realpathSync(buildRoot) && path.basename(resolved).startsWith("mcp-runtime-")) {
        rmSync(resolved, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
      }
    }
  }
}

const reply = payload => process.stdout.write(JSON.stringify({jsonrpc: "2.0", ...payload}) + "\n");
const invalid = (id, code, message) => reply({id, error: {code, message}});

async function handle(message) {
  if (message?.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return invalid(message?.id ?? null, -32600, "Invalid request");
  }
  const {id, method, params} = message;
  if (!Object.hasOwn(message, "id")) return;
  if (method === "initialize") {
    return reply({id, result: {
      protocolVersion: protocols.includes(params?.protocolVersion) ? params.protocolVersion : protocols[0],
      capabilities: {tools: {}}, serverInfo: {name: "cf-project-runtime", version: "1.0.0"},
    }});
  }
  if (method === "ping") return reply({id, result: {}});
  if (method === "tools/list") return reply({id, result: {tools: [tool]}});
  if (method !== "tools/call") return invalid(id, -32601, "Method not found");
  if (params?.name !== tool.name) return invalid(id, -32602, "Unknown tool");
  const args = params.arguments ?? {};
  if (typeof args !== "object" || Array.isArray(args) ||
      Object.keys(args).some(key => key !== "suite" && key !== "rebuild") ||
      (Object.hasOwn(args, "suite") && !tool.inputSchema.properties.suite.enum.includes(args.suite)) ||
      (Object.hasOwn(args, "rebuild") && typeof args.rebuild !== "boolean")) {
    return invalid(id, -32602, "Expected suite api, browser, e2e or all and an optional boolean rebuild");
  }
  try {
    const result = await checkRuntime(args);
    reply({id, result: {content: [{type: "text", text: JSON.stringify(result, null, 2)}], isError: !result.passed}});
  } catch (error) {
    reply({id, result: {content: [{type: "text", text: String(error.message ?? error)}], isError: true}});
  }
}

const input = createInterface({input: process.stdin, crlfDelay: Infinity});
input.on("line", line => {
  let message;
  try { message = JSON.parse(line); }
  catch { return invalid(null, -32700, "Parse error"); }
  void handle(message);
});
