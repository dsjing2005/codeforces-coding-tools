# Codeforces 刷题指南

在 Windows 本机运行的个人练习工具。绑定 Codeforces 账号后，系统根据历史提交、当前水平和近 14 天覆盖周期内的算法主题，每组推荐 4 道题。你在 Codeforces 上做题和提交，在本地工作台查看计时、判题结果和 AI 复盘。

前端使用 React、TypeScript 和 Vite，后端使用 C++17 与 Drogon，练习记录保存在本机 PostgreSQL 中。每个数据目录绑定一个 Codeforces 账号。

## 第一次运行

已有完整本地环境时，在项目根目录双击 `Start.cmd` 即可。**从 GitHub 新克隆的仓库不含 `tools/`、数据库或模型权重**，请先完成以下步骤。

### 1. 准备 Windows x64 环境

- Git、Visual Studio 2022 或 Build Tools 2022，安装「使用 C++ 的桌面开发」工作负载及 Windows SDK。
- CMake 3.20 或更高版本、Node.js 24 LTS 和 npm。确保 PowerShell 能找到 `git`、`cmake.exe`、`node` 和 `npm.cmd`。
- [PostgreSQL Windows x64 二进制包](https://www.enterprisedb.com/download-postgresql-binaries)，本项目使用 PostgreSQL 17 验证。启动脚本会自行初始化数据库，无需另建系统服务。

### 2. 获取源码并安装 C++ 依赖

在 PowerShell 中执行以下命令。首次安装会下载并编译 [vcpkg.json](vcpkg.json) 指定的依赖。

```powershell
git clone https://github.com/dsjing2005/codeforces-coding-tools.git
Set-Location codeforces-coding-tools
git clone https://github.com/microsoft/vcpkg.git tools/vcpkg
.\tools\vcpkg\bootstrap-vcpkg.bat -disableMetrics
.\tools\vcpkg\vcpkg.exe install --triplet x64-windows --x-install-root="$PWD\tools\vcpkg_installed"
```

将 PostgreSQL 压缩包内的 `pgsql` 目录整体放到 `tools/postgresql/`，保留 `bin`、`lib`、`share` 等子目录。启动前检查以下路径，避免多嵌套一层目录。

```text
tools/
├── postgresql/bin/pg_ctl.exe
├── postgresql/bin/initdb.exe
├── postgresql/bin/psql.exe
├── vcpkg/scripts/buildsystems/vcpkg.cmake
└── vcpkg_installed/x64-windows/share/drogon/
```

### 3. 启动工作台

```powershell
.\Start.cmd
```

首次启动会安装前端依赖、构建项目、初始化数据库并打开 [本地工作台](http://127.0.0.1:9080)。保留启动窗口，按 Ctrl+C 或关闭窗口可停止服务。检查后端是否就绪可访问 [健康检查](http://127.0.0.1:9080/healthz)。

| 操作 | PowerShell 命令 |
| --- | --- |
| 启动但不打开浏览器 | `.\Start.cmd -NoBrowser` |
| 停止默认实例 | `.\Start.cmd -Stop` |
| 拉取代码后重新构建并启动 | 先运行 `.\Start.cmd -Stop`，再运行 `.\Start.cmd -Rebuild` |
| 自定义网页、数据库和模型端口 | `.\Start.cmd -WebPort 9180 -DbPort 55433 -ModelPort 9181` |
| 使用另一套数据 | `.\Start.cmd -DataDir D:\cf-data`，停止时也传入相同的 `-DataDir` |

默认网页、数据库和模型端口分别为 `9080`、`55432`、`9081`。三者必须不同。启动失败时先检查依赖路径、端口占用和数据目录下的 `logs/`。

## 完成一组练习

1. 输入 Codeforces handle，点击「绑定并同步」。首次导入需要分页读取提交记录，等待题库和提交同步完成后点击「开始刷题」。
2. 点击题名打开 Codeforces 并开始计时。切换题目会暂停上一题。「暂停」保留累计用时，再点题名可继续。关闭网页不会暂停计时，单题累计满 30 分钟会提醒。
3. 在 Codeforces 提交代码。工作台定期同步，也可点击「同步 Codeforces」。同步到 AC 后，计时按首次通过的提交时间结算。
4. 展开「做题复盘」，填写思路和卡点。「只保存想法」不调用模型。「保存并分析」会触发复盘，重试失败时保留上次诊断。有相应补练题时，后续每组最多安排一道。

「历史记录」可查看练习、比赛和提交。「比赛列表」按北京时间展示公开赛程，无需绑定账号。

## 源码同步与 AI 复盘

基础刷题、计时和公开提交同步无需配置模型。需要同步自己的提交源码时，在 [Codeforces API 设置](https://codeforces.com/settings/api) 创建凭据，在工作台授权源码同步。材料齐全时，复盘使用题面、输入输出、样例、首次提交完整源码、截至首次 AC 的相邻版本 diff、个人笔记和最近两条追问回答。通过版本的完整源码可在「分析材料」中展开查看。

| 模式 | 配置 |
| --- | --- |
| 本地 Qwen（默认） | 将 [llama.cpp](https://github.com/ggml-org/llama.cpp/releases) 的 Windows 运行包解压到 `tools/llama.cpp/`，确保包含 `llama-server.exe` 和配套 DLL。将 Qwen3.5-4B 的 Q4_K_M 权重放在 `data/models/Qwen3.5-4B-Q4_K_M.gguf`。首次本地复盘时按需加载。 |
| DeepSeek | 在工作台绑定 DeepSeek API Key，新任务使用 `deepseek-flash`。解绑后新任务切回本地 Qwen。 |

**隐私与费用**　云端复盘会向 DeepSeek 发送题面、代码和个人反馈等分析材料，并消耗 API 额度。默认数据目录 `data/` 含数据库、日志和本机凭据，请勿上传或公开。自定义数据目录建议放在仓库外。

## 开发与回归测试

在准备好上述构建依赖后，使用 PowerShell 从项目根目录运行。浏览器测试需要 Microsoft Edge。

```powershell
# 构建前后端
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\Build.ps1

# 安装测试依赖并执行隔离回归
npm.cmd --prefix mcp ci --ignore-scripts
node tests/review-model-flow.cjs --browser --playwright-e2e --cleanup
```

回归使用临时 PostgreSQL、动态端口和模拟判题及模型服务，覆盖推荐、暂停与恢复、WA → AC、同步、反馈、复盘和异常重试。测试不会向 Codeforces 提交代码。真实浏览器验收、两种 MCP 的配置和操作边界见 [MCP 使用说明](mcp/README.md)。

## 项目导航

| 路径 | 内容 |
| --- | --- |
| [frontend/src](frontend/src) | 工作台、比赛列表和复盘界面 |
| [backend](backend) | HTTP API、同步、推荐、计时和模型调用 |
| [schema.sql](schema.sql) · [sql](sql) | 数据表、视图、索引和考点数据 |
| [scripts](scripts) | Windows 构建、启动与停止脚本 |
| [tests](tests) · [mcp](mcp) | 隔离回归、浏览器验收和 [10 道 2500–3200 分测试题](mcp/codeforces-cases.json) |
| [MVP.md](MVP.md) · [修改记录](修改记录.md) | 产品规则、验收标准和变更历史 |
