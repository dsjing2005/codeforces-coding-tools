-- Evidence-linked follow-ups from the recent reviews. An explicit mark may
-- describe a supported alternative solution beyond Codeforces' official tags.
INSERT INTO practice_skills (skill_key, topic, label, criterion, exact_match_only) VALUES
    ('binary_search_float_bounds', 'binary search', '浮点二分初始区间', '只用于进入循环前的上下界取值或可行性含义，例如初始右边界太小而排除最优解。', true),
    ('binary_search_float_termination', 'binary search', '浮点二分收敛与停止', '用于开始循环后的收缩与停止，例如中点因舍入等于端点、做了整数式加减一、精度不足或循环无法停止。初始范围正确也可能出现这些错误。', true),
    ('dfs_neighbor_directions', 'dfs and similar', '搜索邻接方向枚举', '在二维或三维状态中按题意枚举所有合法方向。卡点在混淆相邻方向与对角线、漏掉某个轴或漏查越界。', true),
    ('dfs_visited_marking', 'dfs and similar', '搜索访问标记与去重', 'DFS 或 BFS 的卡点在何时标记已访问状态，以及是否按完整状态记录，导致重复访问、重复计数或无限递归。', true),
    ('greedy_sign_zero_cases', 'greedy', '贪心选数的正负零分支', '符号、负数奇偶性或零会改变贪心的选择。卡点在奇数个负数、零或全非正等边界场景。', true),
    ('brute_force_bounded_candidates', 'brute force', '利用小值域枚举候选', '先依据题目上限确定有限候选，再逐个计算真实目标值或验证另一变量。卡点在漏枚举或错误假设目标单调。', true),
    ('brute_force_integer_remainder', 'brute force', '整除交易与剩余金额', '物品、购买次数或面额有整数限制。卡点在整除取整后遗漏余量、把剩余金额全部花掉或漏算等于预算的边界。', true),
    ('implementation_segment_remaining', 'implementation', '分段后更新剩余量', '按长度或区间依次分段，生成一段后要消耗本段长度或配额，并更新下一段的起点或剩余范围。', true)
ON CONFLICT (skill_key) DO UPDATE
SET topic = excluded.topic, label = excluded.label, criterion = excluded.criterion,
    exact_match_only = excluded.exact_match_only
WHERE (practice_skills.topic, practice_skills.label, practice_skills.criterion, practice_skills.exact_match_only)
    IS DISTINCT FROM (excluded.topic, excluded.label, excluded.criterion, excluded.exact_match_only);

WITH marks (contest_id, problem_index, skill_key, rationale, common_mistake, requirement, editorial) AS (VALUES
    (1343, 'C', 'greedy_sign_zero_cases', '最长异号交替子序列必须从每个同号段中选一个数，段内取最大值才使和最大。', '把全负段的最优值初始化为零，或者忘记结算末段。', '用全负数及交替正负数检查每段初值和末段结算。', NULL),
    (1406, 'B', 'greedy_sign_zero_cases', '恰选五个数的最大乘积可能来自成对的极小负数和较大的正数。', '只取最大的五项，遗漏成对的大负数或全负时的最优负积。', '排序后枚举从两端各取几个，保留全负和含零的候选。', NULL),
    (1822, 'B', 'greedy_sign_zero_cases', '两个数的最大乘积只需比较最大的两个数和最小的两个数。', '只比较最大的两个数，或先用 32 位整数相乘再转成长整数。', '用绝对值较大的负数对验证，并在乘法前提升整数类型。', NULL),
    (1791, 'E', 'greedy_sign_zero_cases', '相邻成对变号保持负数数量的奇偶性，必须留负号时应选择绝对值最小的项。', '负数为奇数时直接减去最小绝对值，忘记它已作为正数计入总和。', '说明如何移动负号，并判断有零时的最优值。', NULL),
    (1343, 'A', 'brute_force_bounded_candidates', '每天数量翻倍时，总量等于首日数量乘以形如二次幂减一的因子。', '允许只分一天，或者先计算超出整数范围的二次幂。', '从至少两天开始枚举天数，找到可整除的因子。', NULL),
    (1352, 'E', 'brute_force_bounded_candidates', '正数连续段和随右端点扩大而增长，超过数组可能出现的最大值后就无需继续。', '把单个元素也算作区间和，或遗漏原数组中重复出现的合法元素。', '只标记长度至少二的区间和，再按原数组出现次数计数。', NULL),
    (1999, 'B', 'brute_force_bounded_candidates', '两名玩家各有两种出牌顺序，全部顺序组合可以直接模拟。', '只枚举一方的顺序，或将总获胜轮数相同的情况算成胜利。', '枚举四种顺序组合，区分单轮平局和整局获胜。', NULL),
    (2037, 'B', 'brute_force_bounded_candidates', '矩阵长宽的乘积由剩余整数数量确定，可以只枚举该数的因子对。', '只判断值是否存在，忽略相等的两个维度需要两次出现。', '用出现次数验证候选，长宽相同时需要两份。', NULL),
    (1992, 'A', 'brute_force_bounded_candidates', '三次加一在三个变量之间只有少量分配方案。', '只考虑三次操作分配给同一项的情况。', '枚举非负的三元分配，比较所有合法乘积。', NULL),
    (1154, 'B', 'brute_force_bounded_candidates', '最小值和最大值都要经过至多一次相同幅度的变化才能相等，因此候选幅度有限。', '极差为奇数时直接取整数一半，或只验证最大和最小元素。', '尝试极差及其整数一半，并逐项验证所有元素。', NULL),
    (1881, 'B', 'brute_force_bounded_candidates', '切割次数很少，最终等长小段的总数只可能落在很短的范围中。', '检查总长度能被段数整除后，忘记验证每根线的长度。', '枚举最终段数，再检查每根原线是否都能整除候选长度。', NULL),
    (1095, 'A', 'implementation_segment_remaining', '每次输出一个字符后，下个目标位置与当前下标的距离逐次增加。', '多跳过一个字符，或者在读取首字符前先移动下标。', '逐段模拟长度增长，核对最后一段的起始下标。', NULL),
    (1915, 'D', 'implementation_segment_remaining', '根据末尾字符是元音还是辅音，可以确定最后一个音节占用两个还是三个字符。', '从左侧过早决定音节长度，或反转了音节内部的字符。', '从末尾切分并扣除已消费长度，输出时恢复音节顺序。', NULL),

    (42,'A','binary_search_float_bounds','题解给出比例上界 min(b_i/a_i)，这也为连续比例二分提供可证明的上界。','把比例限制在一以内，或用整数除法截断 b_i/a_i。','按实数比例二分，并用题解的直接公式对拍。',884),
    (42,'A','binary_search_float_termination','用每份原料约束检查实数比例时，可以通过固定迭代次数控制精度。','套整数二分的 mid±1，或中点舍入到端点之后仍让循环继续。','用 double 和固定迭代次数求比例，最后再应用锅容量限制。',884),
    (780,'B','binary_search_float_bounds','给定时间后，每个人可到达一个区间，所有区间有交集时即可会合。','将坐标上限直接当作时间，或给太小的右端点导致区间中没有可行解。','用总坐标跨度除以最小速度构造可行时间上界。',50854),
    (780,'B','binary_search_float_termination','交集能否非空形成单调判定，可通过固定次数的实数二分收敛。','把可行中点向上取整，或让左右端点在精度上不再变化时无限循环。','保留可行的一侧，用固定轮数输出满足误差要求的时间。',50854),
    (1059,'D','binary_search_float_bounds','固定半径后，每个点限制圆心横坐标的可选区间；选定一个横坐标可推导可行半径上界。','只用横坐标跨度作为半径上界，或者没有先处理点位于轴两侧的无解情况。','选定一个圆心横坐标，由圆内条件推导右端点。',62238),
    (1059,'D','binary_search_float_termination','在半径可行性判定中，圆心区间的限制含平方根，连续半径需要稳定的停止条件。','直接对负的根号被开方数开根，或为了极小绝对误差让中点卡在同一浮点值。','先检查根号定义域，再用固定轮数收缩半径。',62238),
    (1730,'B','binary_search_float_bounds','已知时刻 T 后每人可达区间随 T 增大而扩张，可以二分最早会合时间。','把最迟准备时间忽略为零，或者把坐标范围当作答案时间范围。','下界取最迟准备时间，上界再加坐标跨度。',107293),
    (1730,'B','binary_search_float_termination','会合时刻连续，二分后须从最终可行时间对应的交集中取会合位置。','输出收敛的时间而非位置，或用不稳定的浮点等号判断是否收敛。','固定轮数二分时间，再从最终交集取一个位置。',107293),
    (492,'B','binary_search_float_bounds','题目可按半径二分，判定从街道起点到终点是否被所有照明区间连续覆盖。','只检查相邻灯间距的一半，忽略街道两端到最近路灯的距离。','用 [0,l] 二分半径，并与排序后的直接公式互相校验。',NULL),
    (492,'B','binary_search_float_termination','半径可以是非整数，二分时要保留分数答案及输出精度。','把相邻灯距离除以二时做了整数除法，或用整数端点更新丢掉半径的小数部分。','用浮点半径判定覆盖，固定轮数后按精度要求输出。',NULL),

    (60,'B','dfs_neighbor_directions','三维纯面邻接只允许每次在一个轴上移动一格。','同时改变两个坐标形成对角移动，或忘记向上一层和下一层搜索。','列出六个三维方向，逐一验证只有一个坐标分量非零。',1317),
    (510,'B','dfs_neighbor_directions','相同颜色的四邻接格子形成无向图，可以用搜索找环。','加入对角方向，或在读邻居颜色之前忘记判坐标是否合法。','只枚举四邻格，先检查边界，再判断颜色与父节点。',16173),
    (242,'C','dfs_neighbor_directions','国王可以走八邻格，但每个下一格还必须在稀疏的允许集合里。','套用四个方向漏掉斜走，或者把矩形边界内的格子一概当成可走。','枚举八个非零方向，只访问允许集合内的坐标。',5837),
    (377,'A','dfs_neighbor_directions','只沿四邻接空格扩展，保留一次遍历中选出的连通部分。','从一格斜跨墙体，或把行列的边界条件写反。','检查四个边缘位置的邻居，再按遍历顺序处理可留的空格。',10157),
    (1829,'E','dfs_neighbor_directions','湖泊由四邻接的正深度格子构成，对角接触的格子分属不同湖泊。','把仅有对角接触的两个湖合并。','用两个只在对角接触的非零格子检查方向表。',116108),

    (60,'B','dfs_visited_marking','三维洪泛遍历的状态是完整的层、行、列三元组。','缺少访问标记，或用二维标记把不同楼层的同坐标错误合并。','进入格子时立即标记完整坐标，并用跨楼层回路测试。',1317),
    (242,'C','dfs_visited_marking','BFS 中允许格一旦首次入队，后续路径无需再把同一坐标入队。','直到出队才标记访问，导致同一坐标从多个前驱重复进入队列。','在入队时标记或移除允许集合中的坐标。',5837),
    (377,'A','dfs_visited_marking','DFS 的首次访问次序用于选择保留下来的连通空格，每格必须只出现一次。','回到父格或从其他路径再次访问，导致保留格数和封墙数不符。','标记格子后再递归，核对遍历序列没有重复。',10157),
    (1829,'E','dfs_visited_marking','对每个湖只累计一次格子深度，求所有连通块之和的最大值。','在递归返回后才标记或使用未清理的深度，重复累计同一格子。','首次访问时标记并累计，最后对每片湖的总和取最大。',116108),
    (520,'B','dfs_visited_marking','两个按钮的操作可看成状态图，最短路 BFS 需要记录每个数字是否已经入队。','反复访问乘二后再减一能到达的旧状态，导致队列膨胀。','用入队即标记的 BFS，对照贪心解验证步数。',16736),

    (45,'I','greedy_sign_zero_cases','最大非空乘积取决于负数个数的奇偶性、零和是否只剩一个负数。','丢掉奇数个负数时删错绝对值，或删完后输出空集合而漏掉零。','分别测试只有零、单个负数、奇数个负数和有正数。',NULL),
    (1042,'C','greedy_sign_zero_cases','构造乘积操作时，须把零和多余负数安排在不会损失最终目标的删除步骤里。','先把零乘进应保留的积，或者在出现奇数个负数时删除了绝对值最大的负数。','对奇偶负数和全零分别模拟最终保留的下标。',61891),
    (1447,'B','greedy_sign_zero_cases','符号翻转受负数奇偶性约束，可利用绝对值最小的元素承担最终代价。','负数为奇数时丢错代价，或漏掉零能以零代价消除约束。','用同一组绝对值分别测试负数数量奇偶及含零。',82067),

    (38,'C','brute_force_bounded_candidates','可用长度的上限很小，逐个计算可行数量对应的目标值。','只取第一种可行长度当作最优，或者把可行的长度范围和收益排序混为一谈。','枚举所有长度并用 3、5、5、8 这样的反例核对。',812),
    (1490,'C','brute_force_bounded_candidates','固定一个正整数立方的底数后，可用预计算集合判断剩余量是否为另一个正立方。','由于底数上限小想当然设得过低，或把零当成允许的第二个正立方。','根据输入上限推导枚举范围，再检查余数为零的情况。',87874),
    (122,'A','brute_force_bounded_candidates','输入上限使需要考虑的幸运数个数很少，可枚举再逐个检查整除。','只检查输入本身是否幸运，或只检查一位幸运数。','生成不超过输入上限的全部幸运数，再判断是否有因子。',NULL),

    (41,'B','brute_force_integer_remainder','固定买入和卖出日期时，只能用本金买整数单位的货币，买入后余款仍要保留。','将本金整除买价后直接乘卖价，丢掉原有未用余额。','使用本金不能整除买价的用例验证卖出后的总金额。',1620),
    (1671,'C','brute_force_integer_remainder','固定买入包数后，预算减前缀和的余量决定可承担多少次整数涨价。','预算恰好等于前缀和时，把能购买的天数算成零，漏掉首日。','从整除式推导天数，检查预算恰好等于前缀和。',102181),
    (1256,'A','brute_force_integer_remainder','先用不超过目标且数量有限的大面额，再判断剩余金额能否用一元硬币补齐。','用目标对面额的原始取模作为余量，忘记可用的大面额硬币可能不足。','用实际选取的大面额枚数乘面额，从目标中减掉再检查余量。',71184),

    (44,'E','implementation_segment_remaining','先检验段数与允许长度范围能否覆盖全串，再按短段和多一个字符的长段分配全部字符。','每分配一个长段没有扣减剩余长段数，或移动索引时多消费一个字符。','用整除和余一的输入核对每段长度及处理后剩余字符。',833),
    (1006,'B','implementation_segment_remaining','定下各段的截断位置后，最后一段仍须覆盖剩余全部元素。','忘记更新下一段的起点，或漏掉最后一个选中元素后面的部分。','核对所有段长之和等于 n，且段数刚好为 k。',60672),
    (1353,'D','implementation_segment_remaining','占用中点后只把左右仍未分配的子区间放回候选，空段要跳过。','把已分配的中点又放回某个子段，或用旧边界计算剩余长度。','每次操作后检查两个剩余区间去掉中点且长度和少一。',77373)
)
INSERT INTO problem_skills (contest_id, problem_index, skill_key, rationale, common_mistake, practice_requirement, reference_url)
SELECT contest_id, problem_index, skill_key, rationale, common_mistake, requirement,
       coalesce('https://codeforces.com/blog/entry/' || editorial,
                'https://codeforces.com/problemset/problem/' || contest_id || '/' || problem_index)
FROM marks
ON CONFLICT (contest_id, problem_index, skill_key) DO UPDATE
SET rationale = excluded.rationale, common_mistake = excluded.common_mistake,
    practice_requirement = excluded.practice_requirement, reference_url = excluded.reference_url
WHERE (problem_skills.rationale, problem_skills.common_mistake, problem_skills.practice_requirement, problem_skills.reference_url)
    IS DISTINCT FROM (excluded.rationale, excluded.common_mistake, excluded.practice_requirement, excluded.reference_url);
