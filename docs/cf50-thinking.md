# CF50 Thinking 对照记录 · 4096 token

同题按首次生成配对，保留所有失败。全项通过指本地样例、边界和 16 个随机小规模测试全部符合预期。

| Thinking | 题数 | 有效题解 | 编译 | 样例 | 全项通过 | 截断 | 输出 token | 累计分钟 | 平均秒/题 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 关闭 | 50 | 39 | 36 | 26 | 23 | 11 | 89692 | 28.86 | 34.63 |
| 开启 | 50 | 0 | 0 | 0 | 0 | 50 | 204800 | 65.46 | 78.55 |

新增通过（无），退步（71A、313B、231A、230B、414B、189A、455A、50A、580C、580A、489B、706C、318A、295A、459D、337A、467B、61E、118A、550A、1690D、1374B、1272E）。

代码逐字一致 0 题，执行轨迹摘要一致 0 题。生成耗时变化 36.60 分钟（126.8%）。

| Rating | 已测 | 关闭 全项通过 | 开启 全项通过 | 关闭 截断 | 开启 截断 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 800–1000 | 10 | 9 | 0 | 0 | 10 |
| 1100–1300 | 10 | 5 | 0 | 1 | 10 |
| 1400–1600 | 10 | 6 | 0 | 2 | 10 |
| 1700–1900 | 10 | 3 | 0 | 4 | 10 |
| 2000–2200 | 10 | 0 | 0 | 4 | 10 |

## 原先截断的题目

| 题号 | 开启 结果 | 输出 token | 关闭 秒 | 开启 秒 |
| --- | --- | ---: | ---: | ---: |
| 520B | truncated | 4096 | 78.37 | 78.81 |
| 339D | truncated | 4096 | 78.77 | 78.27 |
| 617E | truncated | 4096 | 78.81 | 78.42 |
| 427C | truncated | 4096 | 78.51 | 78.82 |
| 161D | truncated | 4096 | 79.13 | 78.70 |
| 474F | truncated | 4096 | 78.30 | 78.31 |
| 276D | truncated | 4096 | 78.97 | 78.28 |
| 514C | truncated | 4096 | 78.42 | 78.60 |
| 570D | truncated | 4096 | 78.61 | 78.39 |
| 371C | truncated | 4096 | 78.60 | 78.46 |
| 1613C | truncated | 4096 | 78.43 | 78.33 |

## 推理与答案

检测到推理活动 50 题。截断时最终答案为空 50 题，已有部分答案 0 题。总解码秒数 3911.68，独立思考秒数 未知。

输出上限由推理和最终答案共享。解码时间包含两者。字节数按 UTF-8 计，不换算成 token 或时长。服务模板会影响实际输入 token 数。

| 题号 | 关闭结果 | 开启结果 | 推理字节 | 答案字节 | 总输出 token | 解码秒 | 独立思考秒 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| 71A | passed | truncated | 15553 | 0 | 4096 | 78.51 | 未知 |
| 313B | passed | truncated | 12021 | 0 | 4096 | 78.16 | 未知 |
| 520B | truncated | truncated | 11236 | 0 | 4096 | 78.60 | 未知 |
| 466C | wrong-answer | truncated | 13392 | 0 | 4096 | 78.52 | 未知 |
| 86D | wrong-answer | truncated | 13029 | 0 | 4096 | 78.39 | 未知 |
| 231A | passed | truncated | 15038 | 0 | 4096 | 78.02 | 未知 |
| 230B | passed | truncated | 13597 | 0 | 4096 | 78.24 | 未知 |
| 414B | passed | truncated | 12233 | 0 | 4096 | 78.08 | 未知 |
| 339D | truncated | truncated | 12615 | 0 | 4096 | 78.07 | 未知 |
| 617E | truncated | truncated | 14246 | 0 | 4096 | 78.22 | 未知 |
| 266B | wrong-answer | truncated | 13153 | 0 | 4096 | 78.13 | 未知 |
| 189A | passed | truncated | 13713 | 0 | 4096 | 78.25 | 未知 |
| 455A | passed | truncated | 13394 | 0 | 4096 | 78.43 | 未知 |
| 427C | truncated | truncated | 13864 | 0 | 4096 | 78.50 | 未知 |
| 380C | output-limit | truncated | 14040 | 0 | 4096 | 78.24 | 未知 |
| 50A | passed | truncated | 14452 | 0 | 4096 | 78.22 | 未知 |
| 327A | wrong-answer | truncated | 11976 | 0 | 4096 | 78.21 | 未知 |
| 580C | passed | truncated | 14060 | 0 | 4096 | 78.06 | 未知 |
| 161D | truncated | truncated | 12715 | 0 | 4096 | 78.50 | 未知 |
| 474F | truncated | truncated | 12757 | 0 | 4096 | 78.04 | 未知 |
| 580A | passed | truncated | 12988 | 0 | 4096 | 78.03 | 未知 |
| 489B | passed | truncated | 11129 | 0 | 4096 | 78.40 | 未知 |
| 706C | passed | truncated | 12068 | 0 | 4096 | 78.38 | 未知 |
| 276D | truncated | truncated | 11831 | 0 | 4096 | 78.08 | 未知 |
| 514C | truncated | truncated | 13980 | 0 | 4096 | 78.32 | 未知 |
| 318A | passed | truncated | 12491 | 0 | 4096 | 78.33 | 未知 |
| 466A | wrong-answer | truncated | 12016 | 0 | 4096 | 78.01 | 未知 |
| 295A | passed | truncated | 13377 | 0 | 4096 | 78.24 | 未知 |
| 459D | passed | truncated | 11128 | 0 | 4096 | 78.08 | 未知 |
| 570D | truncated | truncated | 14186 | 0 | 4096 | 78.16 | 未知 |
| 337A | passed | truncated | 14165 | 0 | 4096 | 78.20 | 未知 |
| 467B | passed | truncated | 13195 | 0 | 4096 | 78.28 | 未知 |
| 371C | truncated | truncated | 12533 | 0 | 4096 | 78.25 | 未知 |
| 61E | passed | truncated | 14558 | 0 | 4096 | 78.20 | 未知 |
| 1132F | wrong-answer | truncated | 13750 | 0 | 4096 | 78.30 | 未知 |
| 118A | passed | truncated | 14918 | 0 | 4096 | 78.06 | 未知 |
| 1613C | truncated | truncated | 11048 | 0 | 4096 | 78.13 | 未知 |
| 550A | passed | truncated | 12067 | 0 | 4096 | 78.13 | 未知 |
| 118D | compile-error | truncated | 11109 | 0 | 4096 | 78.04 | 未知 |
| 1370D | wrong-answer | truncated | 12626 | 0 | 4096 | 78.04 | 未知 |
| 1690D | passed | truncated | 14741 | 0 | 4096 | 78.50 | 未知 |
| 1472C | wrong-answer | truncated | 10999 | 0 | 4096 | 78.49 | 未知 |
| 1324D | compile-error | truncated | 12275 | 0 | 4096 | 78.15 | 未知 |
| 474D | wrong-answer | truncated | 11795 | 0 | 4096 | 78.12 | 未知 |
| 1359D | wrong-answer | truncated | 11980 | 0 | 4096 | 77.97 | 未知 |
| 1374B | passed | truncated | 13014 | 0 | 4096 | 78.29 | 未知 |
| 1538C | compile-error | truncated | 12845 | 0 | 4096 | 78.44 | 未知 |
| 1519D | wrong-answer | truncated | 10956 | 0 | 4096 | 78.16 | 未知 |
| 1272E | passed | truncated | 12364 | 0 | 4096 | 78.13 | 未知 |
| 242E | wrong-answer | truncated | 12870 | 0 | 4096 | 78.35 | 未知 |

## 复现标识

两组按题核对了模型与服务文件、提示版本、输入指纹、其余推理参数和用例摘要。后端分别构建。耗时来自后端，包含失败，未计入编译和执行。详见[运行方法与限制](cf50.md)。

- 关闭 生成记录 SHA-256　3a47e98852f1e441d82dc95fca6853be468d0fb5c2b0e94a299fa3f7247b3035
- 开启 生成记录 SHA-256　c64043668a9006fa9e7ebd057d76aa296ef07d20bf3b27dd01f626e33b947499
- 开启 后端 SHA-256　1fbcaab21b498bc49bbd73f780a22447d3c5054fcbd44f224c8a23a4374f2039
- 用例 SHA-256　1dd88fadb5262d633575dece8ce01cf7533ea2c9e48a41eae15fc12613dc2895
