# 项目运行时检查 MCP

本目录提供项目回归 MCP 和 Microsoft 官方 Playwright MCP。回归使用临时 PostgreSQL、动态本机端口和模拟上游。Playwright MCP 可以操作实际运行的项目和 Codeforces 公共页面。

## 接入客户端

Windows 需要 Node.js 22 或更新版本、Microsoft Edge 和项目已有的构建依赖。安装锁定的 MCP 依赖。

```powershell
npm --prefix mcp ci --ignore-scripts
```

在支持 stdio 的客户端添加两个服务。以下是 Codex 的 TOML 配置示例，路径按实际项目目录调整。

```toml
[mcp_servers.cf_runtime]
command = "node"
args = ["D:/gpt_codex/cf_project/mcp/server.mjs"]
tool_timeout_sec = 300

[mcp_servers.cf_playwright]
command = "node"
args = ["D:/gpt_codex/cf_project/mcp/node_modules/@playwright/mcp/cli.js", "--browser", "msedge", "--isolated", "--no-webmcp", "--output-dir", "D:/gpt_codex/cf_project/build/playwright-mcp"]
tool_timeout_sec = 120
```

## 三种验收

| 场景 | 数据与操作 | 核对内容 |
| --- | --- | --- |
| 日常回归 | `check_runtime` 使用 `suite: "e2e"`，在真实浏览器中从测试集点题，向浏览器拦截的模拟题面提交两份代码 | 模拟 WA 和 AC 的先后顺序、同步次数、计时开始与停止、填写反馈，以及复盘走向预期模型 |
| 真实同步验收 | 通过 Playwright MCP 点击本机项目的已做题目，并读取 Codeforces 公共判题 API。可从项目页面显式触发同步和复盘 | 同一用户、题号、提交 ID 与判定，项目的提交次数、AC 时间、结算用时，以及本次复盘实际使用的模型 |
| 真实提交验收 | 授权后，在测试账号下选一道测试题，确认待提交代码和语言，再操作 Codeforces 提交页 | 官方提交、实际判定、项目同步和复盘的完整流程 |

### 隔离测试

`check_runtime` 支持 `api`、`browser`、`e2e` 和 `all`。默认使用临时目录从当前代码构建并跑全部检查。指定 `rebuild: false` 可复用本地构建。直接运行隔离端到端检查的命令如下。

```powershell
node tests/review-model-flow.cjs --e2e-only --cleanup
```

### 真实同步与复盘

启动项目后，选择当前绑定用户曾在项目里做过并 AC 的一道题。默认只是读取。如果历史记录里没有 2500 分以上的题，可用普通历史题核对同步，并继续使用 2500 分以上测试集验证隔离流程。

```powershell
npm --prefix mcp run live -- --contest 510 --index B
npm --prefix mcp run live -- --contest 510 --index B --sync --review
```

`--sync` 点击项目的同步按钮。`--review` 使用该题已有的反馈触发一次新的复盘，沿用项目当前配置的 DeepSeek 或 Qwen。正常的 DeepSeek 调用可能消耗 API 额度。真实判题比对使用 Codeforces 公共 API，题面如果出现站点验证，脚本会单独报告页面状态。

2026-12-07 已通过隔离端到端检查和 510B 的真实同步复盘验收。验收记录包含官方判定比对、计时和实际使用的模型。真实提交验收待测试账号授权。 [修改记录](../修改记录.md)

## Codeforces 2500+ 测试集

题名和评分已通过 Codeforces 官方题库 API 核对。机器可读清单见 [codeforces-cases.json](./codeforces-cases.json)。

| 题目 | Rating | 官方题名 |
| --- | ---: | --- |
| [868F](https://codeforces.com/problemset/problem/868/F) | 2500 | Yet Another Minimization Problem |
| [321E](https://codeforces.com/problemset/problem/321/E) | 2600 | Ciel and Gondolas |
| [547D](https://codeforces.com/problemset/problem/547/D) | 2600 | Mike and Fish |
| [1178F2](https://codeforces.com/problemset/problem/1178/F2) | 2600 | Long Colorful Strip |
| [896C](https://codeforces.com/problemset/problem/896/C) | 2600 | Willem, Chtholly and Seniorious |
| [235C](https://codeforces.com/problemset/problem/235/C) | 2700 | Cyclical Quest |
| [455D](https://codeforces.com/problemset/problem/455/D) | 2700 | Serega and Fun |
| [19E](https://codeforces.com/problemset/problem/19/E) | 2900 | Fairy |
| [914F](https://codeforces.com/problemset/problem/914/F) | 3000 | Substrings in a String |
| [1209G2](https://codeforces.com/problemset/problem/1209/G2) | 3200 | Into Blocks (hard version) |
