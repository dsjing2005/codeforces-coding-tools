#include "submission_evidence.h"

#include <algorithm>
#include <iterator>
#include <optional>
#include <sstream>

std::string utf8Prefix(const std::string &text, std::size_t bytes) {
    if (text.size() <= bytes) return text;
    while (bytes > 0 && (static_cast<unsigned char>(text[bytes]) & 0xc0) == 0x80) --bytes;
    return text.substr(0, bytes);
}

namespace {

struct Diff {
    std::string text;
    bool truncated = false;
    JsonValue citations{Json::arrayValue};
};

std::vector<std::string> lines(const std::string &source) {
    std::istringstream stream(source);
    std::vector<std::string> result;
    for (std::string line; std::getline(stream, line);) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        result.push_back(line);
    }
    return result;
}

bool usable(const SubmissionVersion &version) {
    return !version.source.empty() && version.source.find('\0') == std::string::npos;
}

struct LineEdit {
    bool insertion;
    std::size_t index;
};

std::optional<std::vector<LineEdit>> sparseEdits(const std::vector<std::string> &left,
    const std::vector<std::string> &right, std::size_t start, std::size_t leftEnd, std::size_t rightEnd) {
    // Explore the shortest edit paths across the full files, with a bound on large rewrites.
    constexpr int maxEdits = 256;
    constexpr int offset = maxEdits + 1;
    using Coordinate = std::ptrdiff_t;
    const auto leftLength = static_cast<Coordinate>(leftEnd - start);
    const auto rightLength = static_cast<Coordinate>(rightEnd - start);
    std::vector<Coordinate> frontier(2 * offset + 1);
    std::vector<std::vector<Coordinate>> history;
    for (int distance = 0; distance <= maxEdits; ++distance) {
        history.push_back(frontier);
        for (int diagonal = -distance; diagonal <= distance; diagonal += 2) {
            const auto index = offset + diagonal;
            const bool insert = diagonal == -distance ||
                (diagonal != distance && frontier[index - 1] < frontier[index + 1]);
            auto x = insert ? frontier[index + 1] : frontier[index - 1] + 1;
            auto y = x - diagonal;
            while (x < leftLength && y < rightLength && left[start + x] == right[start + y]) {
                ++x;
                ++y;
            }
            frontier[index] = x;
            if (x < leftLength || y < rightLength) continue;

            std::vector<LineEdit> edits;
            for (int step = distance; step > 0; --step) {
                const auto k = x - y;
                const auto &previous = history[step];
                const bool inserted = k == -step ||
                    (k != step && previous[offset + k - 1] < previous[offset + k + 1]);
                const auto prior = inserted ? k + 1 : k - 1;
                x = previous[offset + prior];
                y = x - prior;
                edits.push_back({inserted, start + static_cast<std::size_t>(inserted ? y : x)});
            }
            std::reverse(edits.begin(), edits.end());
            return edits;
        }
    }
    return std::nullopt;
}

Diff compare(const SubmissionVersion &before, const SubmissionVersion &after, std::size_t patchLimit,
             std::size_t &citationIndex) {
    const auto left = lines(before.source);
    const auto right = lines(after.source);
    std::size_t start = 0;
    while (start < left.size() && start < right.size() && left[start] == right[start]) ++start;
    auto leftEnd = left.size();
    auto rightEnd = right.size();
    while (leftEnd > start && rightEnd > start && left[leftEnd - 1] == right[rightEnd - 1]) {
        --leftEnd;
        --rightEnd;
    }
    Diff result;
    auto &patch = result.text;
    if (start > 0 && (leftEnd > start || rightEnd > start)) {
        patch = "  " + utf8Prefix(left[start - 1], 150) + '\n';
    }
    // Record the actual line during reconstruction. Searching the formatted
    // patch cannot distinguish two occurrences of the same statement.
    int removed = 0, added = 0;
    const auto appendLine = [&](const LineEdit &edit) {
        const auto &line = edit.insertion ? right[edit.index] : left[edit.index];
        const auto quote = utf8Prefix(line, patchLimit - patch.size() - 3);
        result.truncated |= quote.size() < line.size();
        patch += (edit.insertion ? "+ " : "- ") + quote + '\n';
        auto &count = edit.insertion ? added : removed;
        if (count >= 5) return;
        const auto excerpt = utf8Prefix(quote, 150);
        if (excerpt.find_first_not_of(" \t") == std::string::npos) return;
        ++count;
        JsonValue citation;
        citation["ref"] = "C" + std::to_string(++citationIndex);
        citation["side"] = edit.insertion ? "+" : "-";
        citation["submissionId"] = edit.insertion ? after.id : before.id;
        citation["line"] = Json::UInt64(edit.index + 1);
        citation["quote"] = excerpt;
        result.citations.append(std::move(citation));
    };
    if (const auto edits = sparseEdits(left, right, start, leftEnd, rightEnd)) {
        for (const auto &edit : *edits) {
            if (patch.size() + 3 >= patchLimit) {
                result.truncated = true;
                break;
            }
            appendLine(edit);
        }
        return result;
    }

    // Large rewrites still provide a bounded excerpt of comparable lines.
    constexpr std::size_t maxLines = 240;
    const auto ln = std::min(maxLines, leftEnd - start);
    const auto rn = std::min(maxLines, rightEnd - start);
    std::vector<std::vector<unsigned short>> lcs(ln + 1, std::vector<unsigned short>(rn + 1));
    for (std::size_t i = ln; i-- > 0;) {
        for (std::size_t j = rn; j-- > 0;) {
            lcs[i][j] = left[start+i] == right[start+j] ?
                static_cast<unsigned short>(1 + lcs[i+1][j+1]) : std::max(lcs[i+1][j], lcs[i][j+1]);
        }
    }
    for (std::size_t i = 0, j = 0; (i < ln || j < rn) && patch.size() + 3 < patchLimit;) {
        if (i < ln && j < rn && left[start+i] == right[start+j]) {
            ++i;
            ++j;
        } else if (j == rn || (i < ln && lcs[i+1][j] >= lcs[i][j+1])) {
            appendLine({false, start+i++});
        } else {
            appendLine({true, start+j++});
        }
    }
    result.truncated = true;
    return result;
}

JsonValue row(const SubmissionVersion &version) {
    JsonValue value(Json::objectValue);
    value["id"] = version.id;
    value["time"] = Json::Int64(version.time);
    value["verdict"] = version.verdict.empty() ? JsonValue() : JsonValue(version.verdict);
    value["language"] = version.language;
    value["hasSource"] = usable(version);
    return value;
}

JsonValue sourceSnapshot(const SubmissionVersion &version, const std::string &prefix) {
    JsonValue result(Json::objectValue);
    result["submissionId"] = version.id;
    result["verdict"] = version.verdict;
    auto &citations = result["citations"];
    citations = JsonValue(Json::arrayValue);
    const auto sourceLines = lines(version.source);
    std::vector<std::size_t> nonempty;
    for (std::size_t index = 0; index < sourceLines.size(); ++index) {
        if (sourceLines[index].find_first_not_of(" \t") != std::string::npos) nonempty.push_back(index);
    }
    constexpr std::size_t headLines = 20;
    constexpr std::size_t tailLines = 12;
    bool truncated = nonempty.size() > headLines + tailLines;
    for (std::size_t i = 0; i < nonempty.size(); ++i) {
        if (i >= headLines && nonempty.size() - i > tailLines) continue;
        const auto index = nonempty[i];
        const auto &line = sourceLines[index];
        const auto trimmed = line.substr(line.find_first_not_of(" \t"));
        const auto quote = utf8Prefix(trimmed, 100);
        JsonValue citation(Json::objectValue);
        citation["ref"] = prefix + std::to_string(citations.size() + 1);
        citation["line"] = Json::UInt64(index + 1);
        citation["quote"] = quote;
        citations.append(std::move(citation));
        truncated = truncated || quote.size() < trimmed.size();
    }
    result["truncated"] = truncated;
    return result;
}

}  // namespace

JsonValue submissionEvidence(const std::vector<SubmissionVersion> &versions, bool cloud) {
    JsonValue result(Json::objectValue);
    const auto ac = std::find_if(versions.begin(), versions.end(),
        [](const SubmissionVersion &version) { return version.verdict == "OK"; });
    result["firstAccepted"] = ac == versions.end() ? JsonValue() : JsonValue(ac->id);
    const auto end = ac != versions.end() ? std::next(ac) : versions.end();
    const auto versionCount = static_cast<std::size_t>(std::distance(versions.begin(), end));
    result["total"] = Json::UInt64(versionCount);
    result["withSource"] = Json::UInt64(std::count_if(versions.begin(), end, usable));
    JsonValue timeline(Json::arrayValue);
    JsonValue diffs(Json::arrayValue);
    std::size_t citationIndex = 0;
    bool comparable = false;
    for (std::size_t index = 1; index < versionCount; ++index) {
        const auto &before = versions[index - 1];
        const auto &after = versions[index];
        if (before.language != after.language || !usable(before) || !usable(after) || before.source == after.source) continue;
        auto change = compare(before, after, cloud ? 16384 : 4200, citationIndex);
        if (change.text.empty()) continue;

        JsonValue diff(Json::objectValue);
        diff["before"] = before.id;
        diff["after"] = after.id;
        diff["diff"] = std::move(change.text);
        diff["truncated"] = change.truncated;
        comparable = comparable || !change.citations.empty();
        diff["citations"] = std::move(change.citations);
        diffs.append(std::move(diff));
    }
    result["hasComparableDiff"] = comparable;
    // Cloud reviews can cite unchanged lines in the first attempt even when a diff exists.
    if ((cloud || !comparable) && !versions.empty() && usable(versions.front())) {
        result["sourceSnapshot"] = sourceSnapshot(versions.front(), "S");
    }
    if (ac != versions.end() && usable(*ac) && ac != versions.begin()) {
        result["acceptedSnapshot"] = sourceSnapshot(*ac, "AC");
    }
    for (auto version = versions.begin(); version != end; ++version) timeline.append(row(*version));
    result["timeline"] = std::move(timeline);
    result["adjacentDiffs"] = std::move(diffs);
    return result;
}
