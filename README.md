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

## 在题卡上获取提示和完整题解

已安装旧版本时，先停止实例，再运行 `.\Start.cmd -Rebuild`，启动器会在当前数据目录执行增量建表。若使用自定义目录和端口，请继续传入原参数。使用下节中的本地模型文件即可，无需云端密钥。

1. 在当前练习或历史练习中打开题卡。提示、题解和复盘共用工作台的「AI 模型」设置。绑定 DeepSeek API Key 后，新任务走云端并消耗 API 额度。未绑定时使用本地 Qwen。生成失败时不会自动切换模型。
2. 点击「给我提示」获取一级提示并回答自测问题。仍卡住时点击「再提示一点」，依次查看局部观察和算法方向。每次只生成一级。题卡自动读取官方题面，缺少关键材料时显示原因。
3. 点击「查看完整题解」检查论证、复杂度与边界，展开或复制 GNU C++17 代码。**未运行**表示程序没有编译、判题或代为提交。模型写的预期输出可能有误。
4. 自行到 Codeforces 提交，回到原题卡同步，在「做题复盘」中记录卡点并分析。

按题目和层级保留结果及生成模型。展开已有题解不会重复调用模型。点击「重新生成」或「重试」时使用当前设置。解绑或更新 Key 会取消尚未发送的提示和题解。重启后中断的辅助任务须手动重试，已发出的云端请求可能已扣费。计时仍由点击题名、暂停、结束练习和实际提交同步控制。

## 源码同步与 AI 复盘

基础刷题、计时和公开提交同步无需配置模型。需要同步自己的提交源码时，在 [Codeforces API 设置](https://codeforces.com/settings/api) 创建凭据，在工作台授权源码同步。材料齐全时，复盘使用题面、输入输出、样例、首次提交完整源码、截至首次 AC 的相邻版本 diff、个人笔记和最近两条追问回答。通过版本的完整源码可在「分析材料」中展开查看。

| 模式 | 配置 |
| --- | --- |
| 本地 Qwen（默认） | 将 [llama.cpp](https://github.com/ggml-org/llama.cpp/releases) 的 Windows 运行包解压到 `tools/llama.cpp/`，确保包含 `llama-server.exe` 和配套 DLL。将 Qwen3.5-4B 的 Q4_K_M 权重放在 `data/models/Qwen3.5-4B-Q4_K_M.gguf`。首次使用本地提示、题解或复盘时按需加载。 |
| DeepSeek | 在工作台绑定 DeepSeek API Key，新任务使用 `deepseek-flash`。解绑后新任务切回本地 Qwen。 |

**隐私与费用**　云端生成会消耗 API 额度。题卡提示和题解只向 DeepSeek 发送题面材料，正式复盘还会发送代码和个人反馈等分析材料。默认数据目录 `data/` 含数据库、日志和本机凭据，请勿上传或公开。自定义数据目录建议放在仓库外。

## 项目导航

| 路径 | 内容 |
| --- | --- |
| [frontend/src](frontend/src) | 工作台、比赛列表和复盘界面 |
| [backend](backend) | HTTP API、同步、推荐、计时和模型调用 |
| [schema.sql](schema.sql) · [sql](sql) | 数据表、视图、索引和考点数据 |
| [scripts](scripts) | Windows 构建、启动与停止脚本 |
