#include "reflection.h"

#include <algorithm>
#include <iterator>
#include <string>
#include <vector>

namespace practice {
namespace {

struct Alias {
    const char *phrase;
    const char *topic;
    const char *skill = "";
};

const Alias aliases[] = {
    {"implementation", "implementation"}, {"模拟", "implementation"},
    {"math", "math"}, {"数学", "math"},
    {"greedy", "greedy"}, {"贪心", "greedy"},
    {"brute force", "brute force"}, {"暴力枚举", "brute force"}, {"枚举", "brute force"},
    {"sortings", "sortings"}, {"排序", "sortings"},
    {"binary search", "binary search"}, {"二分查找", "binary search"}, {"二分答案", "binary search"},
    {"二分", "binary search"},
    {"two pointers", "two pointers"}, {"双指针", "two pointers"}, {"滑动窗口", "two pointers", "two_pointers_window"},
    {"data structures", "data structures"}, {"数据结构", "data structures"},
    {"线段树", "data structures"}, {"树状数组", "data structures"},
    {"线段树区间合并", "data structures", "data_structures_segment_merge"},
    {"单调栈", "data structures", "data_structures_monotonic_stack"},
    {"差分数组", "data structures", "data_structures_difference"},
    {"括号匹配", "data structures", "data_structures_stack"},
    {"dp", "dp"}, {"动态规划", "dp"},
    {"概率dp", "dp", "dp_probability"}, {"概率 dp", "dp", "dp_probability"},
    {"树形dp", "trees", "trees_dp"}, {"树形 dp", "trees", "trees_dp"},
    {"树形动态规划", "trees", "trees_dp"},
    {"graphs", "graphs"}, {"图论", "graphs"}, {"最短路", "graphs"},
    {"拓扑排序", "graphs", "graphs_topological"}, {"并查集", "graphs", "graphs_dsu"},
    {"二分图", "graphs"}, {"二分图染色", "graphs", "graphs_coloring"},
    {"区间调度", "greedy", "greedy_interval_scheduling"},
    {"子集枚举", "brute force", "brute_force_subsets"},
    {"dfs", "dfs and similar"}, {"深搜", "dfs and similar"}, {"深度优先搜索", "dfs and similar"},
    {"strings", "strings"}, {"字符串", "strings"},
    {"number theory", "number theory"}, {"数论", "number theory"},
    {"combinatorics", "combinatorics"}, {"组合数学", "combinatorics"}, {"组合计数", "combinatorics"},
    {"constructive algorithms", "constructive algorithms"}, {"构造", "constructive algorithms"},
    {"bitmasks", "bitmasks"}, {"位运算", "bitmasks"}, {"异或", "bitmasks"}, {"位掩码", "bitmasks"},
    {"trees", "trees"}, {"树上", "trees"}, {"树形", "trees"}, {"树的直径", "trees"}, {"最近公共祖先", "trees"},
    {"geometry", "geometry"}, {"几何", "geometry"},
    {"games", "games"}, {"博弈", "games"},
    {"divide and conquer", "divide and conquer"}, {"分治", "divide and conquer"},
};

bool asciiWord(char c) {
    return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_';
}

std::string lowercase(std::string text) {
    for (auto &c : text) {
        if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
    }
    return text;
}

template <std::size_t Count>
std::vector<std::string> split(const std::string &text, const char *const (&separators)[Count]) {
    std::vector<std::string> parts;
    std::size_t start = 0;
    while (start < text.size()) {
        std::size_t next = text.size();
        std::size_t length = 0;
        for (const auto *separator : separators) {
            const auto offset = text.find(separator, start);
            if (offset < next) {
                next = offset;
                length = std::char_traits<char>::length(separator);
            }
        }
        if (next > start) {
            parts.push_back(text.substr(start, next - start));
        }
        start = next + length;
    }
    return parts;
}

void appendUnique(std::vector<WeakPoint> &topics, const WeakPoint &point) {
    if (std::none_of(topics.begin(), topics.end(), [&](const auto &other) {
        return other.topic == point.topic && other.skill == point.skill;
    })) {
        topics.push_back(point);
    }
}

std::vector<WeakPoint> topicsIn(const std::string &clause) {
    struct Match {
        std::size_t start;
        std::size_t length;
        const Alias *alias;
    };
    std::vector<Match> matches;
    for (const auto &alias : aliases) {
        const std::string phrase = alias.phrase;
        for (auto start = clause.find(phrase); start != std::string::npos;
             start = clause.find(phrase, start + phrase.size())) {
            const auto end = start + phrase.size();
            if (asciiWord(phrase.front()) &&
                ((start > 0 && asciiWord(clause[start - 1])) || (end < clause.size() && asciiWord(clause[end])))) {
                continue;
            }
            matches.push_back({start, phrase.size(), &alias});
        }
    }
    std::sort(matches.begin(), matches.end(), [](const Match &a, const Match &b) {
        return a.start == b.start ? a.length > b.length : a.start < b.start;
    });
    std::vector<WeakPoint> topics;
    std::size_t end = 0;
    for (const auto &match : matches) {
        if (match.start >= end) {
            appendUnique(topics, {match.alias->topic, match.alias->skill});
            end = match.start + match.length;
        }
    }
    return topics;
}

template <std::size_t Count>
bool contains(const std::string &text, const char *const (&phrases)[Count]) {
    return std::any_of(std::begin(phrases), std::end(phrases),
        [&](const char *phrase) { return text.find(phrase) != std::string::npos; });
}

std::vector<WeakPoint> mentionsIn(const std::string &normalized) {
    auto points = topicsIn(normalized);
    const Alias cues[] = {
        {"visited", "dfs and similar", "dfs_visited_marking"},
        {"访问标记", "dfs and similar", "dfs_visited_marking"},
        {"方向数组", "dfs and similar", "dfs_neighbor_directions"},
        {"bfs", "graphs"}, {"广搜", "graphs"}, {"入队", "dfs and similar"},
        {"前缀和", "data structures", "data_structures_prefix"}, {"差分", "data structures", "data_structures_difference"},
        {"优先队列", "data structures", "data_structures_heap_extreme"},
        {"背包", "dp", "dp_knapsack"}, {"状态转移", "dp", "dp_transition"}, {"转移方程", "dp", "dp_transition"},
        {"单调性", "binary search"}, {"滑窗", "two pointers", "two_pointers_window"},
        {"回文", "strings"}, {"容斥", "combinatorics", "combinatorics_inclusion_exclusion"}
    };
    for (const auto &cue : cues) {
        if (normalized.find(cue.phrase) != std::string::npos) appendUnique(points, {cue.topic, cue.skill});
    }
    return points;
}

// Lack of experience ("没用过") doesn't rule out a skill. Keep explicit
// corrections consistent between model hints and saved-note recommendations.
bool rulesOut(const std::string &clause) {
    const char *const excluded[] = {"不是", "并非", "不用", "不需要", "没卡", "不卡", "没有卡",
                                    "不再卡", "不会卡", "不会再卡", "已经会", "掌握了", "没问题",
                                    "已掌握", "会了", "不难", "已解决", "无关", "排除", "没关系"};
    if (contains(clause, excluded)) return true;
    const char *const unfamiliar[] = {"没用过", "没有用过", "没有使用过", "没使用过", "没用好", "没有用好"};
    const char *const unused[] = {"没用", "没有用", "没有使用", "没使用"};
    return contains(clause, unused) && !contains(clause, unfamiliar);
}

}  // namespace

// Clause-level hints for model review only. They never schedule work.
ReportPoints reportPoints(const std::string &text) {
    const char *const separators[] = {"。", "，", ",", "；", ";", "但", "而是", "不过", "其实", "\n"};
    const char *const difficulty[] = {"卡在", "卡住", "不会", "没想到", "不懂", "不理解", "不知道",
                                      "搞不清", "没弄懂", "问题在", "出错", "写错", "不熟", "需要补"};
    ReportPoints result;
    for (const auto &part : split(lowercase(text), separators)) {
        const bool ruledOut = rulesOut(part);
        const bool explicitIssue = !ruledOut && contains(part, difficulty);
        for (const auto &point : mentionsIn(part)) {
            appendUnique(ruledOut ? result.excluded : result.mentioned, point);
            if (explicitIssue) appendUnique(result.difficulties, point);
        }
    }
    return result;
}

std::vector<WeakPoint> weakPoints(const std::string &reflection) {
    const char *const breaks[] = {"。", "！", "？", "；", ".", "!", "?", ";", "\n"};
    const char *const clauses[] = {"，", ",", "但是", "但", "不过", "可是", "而是"};
    const char *const difficulty[] = {
        "卡住", "卡在", "没想到", "没想出", "没有想到", "想不出", "想不到",
        "不会", "不熟", "没思路", "没看出来", "写不出", "做不出", "需要补",
    };
    const char *const ease[] = {
        "一眼就", "一眼看出", "一眼想", "立刻想", "马上想", "很快想", "直接想", "一下就", "顺利",
        "没再卡",
    };
    const char *const steps[] = {"边界", "端点", "转移", "判定", "更新", "复杂度", "证明"};
    const auto text = lowercase(reflection);

    std::vector<WeakPoint> weak;
    for (const auto &sentence : split(text, breaks)) {
        std::vector<WeakPoint> previous;
        for (const auto &clause : split(sentence, clauses)) {
            const auto explicitTopics = topicsIn(clause);
            if (rulesOut(clause)) {
                previous.clear();
                continue;
            }
            if (contains(clause, difficulty) && !contains(clause, ease)) {
                if (!explicitTopics.empty()) {
                    for (const auto &topic : explicitTopics) {
                        appendUnique(weak, topic);
                    }
                } else if (previous.size() == 1 && contains(clause, steps)) {
                    appendUnique(weak, previous.front());
                }
            }
            previous = explicitTopics;
        }
    }
    return weak;
}

}  // namespace practice
