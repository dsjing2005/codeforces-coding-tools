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

## 学习分析

在左侧选择「学习分析」，查看已同步记录生成的个人能力画像。页面只读取本地数据，不调用模型。

- **训练概览**显示去重题数、通过题数、首次 AC 率、平均解题时间和当前 Rating。只有首次 AC 有有效本地计时的题才参与耗时统计。
- **能力雷达和薄弱项表格**展示九个方向的题数、难度和表现。每题可计入多个算法方向。评分结合通过情况、首次 AC、耗时、相对当前 Rating 的难度及近期表现。不足 5 题不定级。表格下方可展开查看公式。
- **成长趋势**可切换全部比赛 Rating、近 12 周刷题数、平均耗时和首次 AC 率。拖动滑块查看历史数值。另有按 200 分分段的通过率及近 30 天热力图。

首次使用此功能前，已部署旧版的用户请停止服务后执行 `.\Start.cmd -Rebuild`，让启动脚本创建[统计视图](sql/learning_analytics.sql)并更新前后端。

## 在一道练习题上试用本地 Qwen

已安装旧版本时，先停止实例，再运行 `.\Start.cmd -Rebuild`，启动器会在当前数据目录执行增量建表。若使用自定义目录和端口，请继续传入原参数。使用下节中的本地模型文件即可，无需云端密钥。

1. 打开当前练习或历史练习的一张题卡。如需针对自己的思路得到提示，展开「补充进度或手动题面」填写「我想到哪了」。这份进度与复盘草稿分开。每次点击提示都会带上当前框里的内容。
2. 点击「给我提示 · 本地 Qwen」获取一级提示并尝试回答自测问题。仍卡住时点击「再提示一点」，依次查看局部观察和算法方向。每次只生成一级。官方题面不可用或图片条件缺失时，勾选「使用手动题面」，补全描述、约束、输入输出和样例后重试。手动材料不会覆盖官方缓存，刷新后请重新填写。
3. 需要完整答案时单独点击「查看完整题解 · 本地 Qwen」。题解只使用题面材料。检查论证、复杂度与边界，展开或复制 GNU C++17 代码。**未运行**表示程序没有编译、判题或代为提交。模型写的预期输出可能有误。
4. 自行到 Codeforces 提交，回到原题卡同步，在「做题复盘」中记录卡点并分析。只有这里的正式复盘会根据已有配置选择本地或云端模型。提示和题解始终在本地生成，失败时不会转到付费服务。

按题目和层级保留结果。重试失败时页面会注明上次成功结果可能已过期。启动器重启后，中断的辅助任务须手动重试。计时仍由点击题名、暂停、结束练习和实际提交同步控制。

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

### 独立评测

以下命令在项目根目录分别运行，均使用临时数据库及动态回环端口。真实评测前退出工作台及其他 llama-server，避免重复加载模型。每次会覆盖对应的本地 JSON 报告。

```powershell
node tests/review-model-flow.cjs --eval-mock --cleanup
node tests/review-model-flow.cjs --eval-real --cleanup
node tests/review-model-flow.cjs --assist-timeout --cleanup
```

模拟报告在 `build/assist-mock.json`，真实报告在 `build/assist-real.json`。第三条命令用延迟服务验证 60 秒超时。结构有效率和模拟判定均不得解释为算法通过率。见[评测基线](docs/assist-baseline.md)和[设计、回退与训练路线](docs/assist-design.md)。

### 离线代码对拍

使用 Node.js 24，从上一步的真实模型开发集报告提取三份代码，分别编译并核对实际输出。首次安装编译工具需要联网，随后可以离线复跑，不需要启动工作台、数据库或模型。

```powershell
npm.cmd --prefix tests/judge ci --ignore-scripts --no-audit --no-fund
node tests/judge/test.mjs
node tests/judge/judge.mjs
```

结果写入 `build/judge-real.json`。Clang 以 GNU++17 模式生成 WebAssembly，运行时只给程序提供测试输入和受限输出。该工具仅适用于当前开发集，不改变题卡的「未运行」状态。见[检查范围和执行限制](docs/assist-baseline.md#离线代码对拍)。

### CF50 分难度独立评测

使用现有本地 Qwen，按五个 Rating 区间各取 10 题。每题只保留首次生成，失败也计入分母。需要上面的 Node.js 24 和测试依赖，生成前退出工作台及其他 llama-server。

```powershell
node tests/holdout/test.mjs
node tests/review-model-flow.cjs --holdout-real --cleanup
node tests/holdout/judge.mjs
node tests/holdout/report.mjs
node tests/holdout/test.mjs --results --browser
```

打开 `build/cf50-v1.html` 可按难度、结果筛选并展开首个反例。生成命令会续跑已有记录，完整记录可直接从第三条命令复评。详见[题集、复现和限制](docs/cf50.md)与[逐题基线](docs/cf50-results.md)。离线小规模对拍无法给出官方判定或账号 Rating。

[输出预算对照](docs/cf50-comparison.md)中，4096 和 8192 token 均通过 23/50，后者耗时增加 51.2%。工作台默认保留 4096。复现步骤见 [8192 输出预算对照](docs/cf50.md#8192-输出预算对照)。

[精简提示词对照](docs/cf50-prompt.md)中，截断从 11 题减少到 2 题，全项通过从 23 题降至 14 题。默认保留原提示词。见[字段诊断](docs/cf50-profiles.md)与[复现命令](docs/cf50.md#截断诊断与精简提示词)。

[Thinking 对照](docs/cf50-thinking.md)使用原提示词，推理和答案共享 4096 token。未限制推理部分时 50 题全部截断，最终答案均为空，算法正确性未测。工作台保持关闭思考。见[独立构建与复现步骤](docs/cf50.md#thinking-对照)。

[限制推理至 1024 token](docs/cf50-thinking-1024.md)后，37 份程序编译成功，21/50 全项通过。关闭思考为 23/50，耗时更短。见[限额组复现步骤](docs/cf50.md#cf50-限额组)。

### LoRA 可行性检查

见[环境、数据与验证步骤](docs/lora-readiness.md)。六道新编 Solver 候选通过 810 次穷举检查，另冻结十道独立验证题。Coach 只测试合成样本的准入规则。尚未启动训练或测量训练峰值。

## 项目导航

| 路径 | 内容 |
| --- | --- |
| [frontend/src](frontend/src) | 工作台、比赛列表和复盘界面 |
| [backend](backend) | HTTP API、同步、推荐、计时和模型调用 |
| [schema.sql](schema.sql) · [sql](sql) | 数据表、视图、索引和考点数据 |
| [scripts](scripts) | Windows 构建、启动与停止脚本 |
| [tests](tests) · [mcp](mcp) | 隔离回归、浏览器验收和 [10 道 2500–3200 分测试题](mcp/codeforces-cases.json) |
| [MVP.md](MVP.md) · [修改记录](修改记录.md) | 产品规则、验收标准和变更历史 |
