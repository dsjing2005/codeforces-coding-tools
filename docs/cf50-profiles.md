# Solver 截断复测

原提示词仅复跑首轮截断题。精简版跑全部题，表中仅列原先或本次截断的题。复测独立统计，不替换首次结果。

重复率为整个 JSON 中已在更早位置出现的 32 字节滑动窗口占比，含重叠窗口。字段长度计转义后的 UTF-8 字节。正常结束时末字段不表示故障。

## 原版复测

| 题号 | 本次结果 | 末字段 | 解析位置 | 末字段字节 | 总字节 | 重复率 |
| --- | --- | --- | --- | ---: | ---: | ---: |
| 520B | truncated | boundaries | value | 6258 | 6514 | 90.0% |
| 339D | truncated | algorithm | value | 17196 | 17214 | 76.2% |
| 617E | wrong-answer | time | closed | 20 | 7438 | 1.9% |
| 427C | passed | time | closed | 8 | 11281 | 2.7% |
| 161D | truncated | code | value | 11485 | 12714 | 43.5% |
| 474F | truncated | algorithm | value | 11471 | 11489 | 6.9% |
| 276D | passed | time | closed | 34 | 3628 | 3.5% |
| 514C | wrong-answer | time | closed | 4 | 2199 | 8.7% |
| 570D | truncated | code | value | 13598 | 14170 | 2.8% |
| 371C | wrong-answer | time | closed | 14 | 3974 | 0.0% |
| 1613C | compile-error | time | closed | 50 | 1811 | 0.0% |

生成记录 SHA-256　ebb7399fca4e00ae8cc7be0d1d869f62e5d8f4d08567719a389002f5f77edd9d

## 精简版

| 题号 | 本次结果 | 末字段 | 解析位置 | 末字段字节 | 总字节 | 重复率 |
| --- | --- | --- | --- | ---: | ---: | ---: |
| 520B | wrong-answer | time | closed | 4 | 1173 | 4.4% |
| 339D | generation-error | time | closed | 0 | 137 | 0.0% |
| 617E | truncated | code | value | 9078 | 9279 | 94.6% |
| 427C | generation-error | time | closed | 0 | 278 | 0.0% |
| 161D | wrong-answer | time | closed | 6 | 1595 | 0.3% |
| 474F | generation-error | time | closed | 0 | 617 | 0.0% |
| 706C | truncated | code | value | 8840 | 9104 | 92.2% |
| 276D | passed | time | closed | 14 | 1047 | 0.0% |
| 514C | wrong-answer | time | closed | 8 | 1212 | 0.0% |
| 570D | generation-error | time | closed | 0 | 137 | 0.0% |
| 371C | wrong-answer | time | closed | 8 | 1361 | 1.0% |
| 1613C | generation-error | time | closed | 0 | 227 | 0.0% |

生成记录 SHA-256　dbd25f775c1f64fde69bfbb40bad9ea97d6848170889d2fa4885ba50521ceaea
