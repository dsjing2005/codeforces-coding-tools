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
};

const Alias aliases[] = {
    {"implementation", "implementation"}, {"模拟", "implementation"},
    {"math", "math"}, {"数学", "math"},
    {"greedy", "greedy"}, {"贪心", "greedy"},
    {"brute force", "brute force"}, {"暴力枚举", "brute force"}, {"枚举", "brute force"},
    {"sortings", "sortings"}, {"排序", "sortings"},
    {"binary search", "binary search"}, {"二分查找", "binary search"}, {"二分答案", "binary search"},
    {"二分", "binary search"},
    {"two pointers", "two pointers"}, {"双指针", "two pointers"}, {"滑动窗口", "two pointers"},
    {"data structures", "data structures"}, {"数据结构", "data structures"},
    {"线段树", "data structures"}, {"树状数组", "data structures"}, {"并查集", "data structures"},
    {"dp", "dp"}, {"动态规划", "dp"},
    {"graphs", "graphs"}, {"图论", "graphs"}, {"最短路", "graphs"}, {"拓扑排序", "graphs"},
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

void appendUnique(std::vector<std::string> &topics, const std::string &topic) {
    if (std::find(topics.begin(), topics.end(), topic) == topics.end()) {
        topics.push_back(topic);
    }
}

std::vector<std::string> topicsIn(const std::string &clause) {
    struct Match {
        std::size_t start;
        std::size_t length;
        const char *topic;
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
            matches.push_back({start, phrase.size(), alias.topic});
        }
    }
    std::sort(matches.begin(), matches.end(), [](const Match &a, const Match &b) {
        return a.start == b.start ? a.length > b.length : a.start < b.start;
    });
    std::vector<std::string> topics;
    std::size_t end = 0;
    for (const auto &match : matches) {
        if (match.start >= end) {
            appendUnique(topics, match.topic);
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

}  // namespace

std::vector<std::string> weakTopics(const std::string &reflection) {
    const char *const breaks[] = {"。", "！", "？", "；", ".", "!", "?", ";", "\n"};
    const char *const clauses[] = {"，", ",", "但是", "但", "不过", "可是"};
    const char *const difficulty[] = {
        "卡住", "卡在", "没想到", "没想出", "没有想到", "想不出", "想不到",
        "不会", "不熟", "没思路", "没看出来", "写不出", "做不出", "需要补",
    };
    const char *const ease[] = {
        "一眼就", "一眼看出", "一眼想", "立刻想", "马上想", "很快想", "直接想", "一下就", "顺利",
        "没卡住", "没有卡住", "不再卡住", "没卡在", "没有卡在", "不再卡在",
        "不会卡", "没再卡",
    };
    const char *const steps[] = {"边界", "端点", "转移", "判定", "更新", "复杂度", "证明"};
    auto text = reflection;
    for (auto &c : text) {
        if (c >= 'A' && c <= 'Z') {
            c = static_cast<char>(c - 'A' + 'a');
        }
    }

    std::vector<std::string> weak;
    for (const auto &sentence : split(text, breaks)) {
        std::vector<std::string> previous;
        for (const auto &clause : split(sentence, clauses)) {
            const auto explicitTopics = topicsIn(clause);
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
