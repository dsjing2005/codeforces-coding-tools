#include "submission_evidence.h"

#include <algorithm>
#include <iterator>
#include <optional>
#include <sstream>
#include <drogon/utils/Utilities.h>

std::vector<SubmissionVersion> get_problem_submission_sources(Database &db, std::int64_t problemId) {
    const auto rows = db.execSqlSync(R"(
        SELECT x.cf_submission_id::text,extract(epoch FROM x.submitted_at)::bigint AS submitted,
               coalesce(x.verdict,'') AS verdict,x.programming_language,
               coalesce(replace(encode(s.source_bytes,'base64'),chr(10),''),'') AS source
        FROM submissions x LEFT JOIN submission_sources s ON s.cf_submission_id=x.cf_submission_id
        WHERE x.profile_id=1 AND x.problem_id=$1
        ORDER BY x.submitted_at,x.cf_submission_id
    )", problemId);
    std::vector<SubmissionVersion> versions;
    for (const auto &row : rows) {
        versions.push_back({row[0].as<std::string>(), row["submitted"].as<std::int64_t>(),
            row["verdict"].as<std::string>(), row["programming_language"].as<std::string>(),
            drogon::utils::base64Decode(row["source"].as<std::string>())});
    }
    return versions;
}

std::string utf8Prefix(const std::string &text, std::size_t bytes) {
    if (text.size() <= bytes) return text;
    while (bytes > 0 && (static_cast<unsigned char>(text[bytes]) & 0xc0) == 0x80) --bytes;
    return text.substr(0, bytes);
}

namespace {

struct Diff {
    std::string text;
    bool truncated;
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

Diff compare(const SubmissionVersion &before, const SubmissionVersion &after) {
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
    constexpr std::size_t patchLimit = 4200;
    std::string patch;
    if (start > 0 && (leftEnd > start || rightEnd > start)) {
        patch = "  " + utf8Prefix(left[start - 1], 150) + '\n';
    }
    bool clippedLine = false;
    const auto appendLine = [&](const char *prefix, const std::string &line) {
        const auto quote = utf8Prefix(line, patchLimit - patch.size() - 3);
        clippedLine = clippedLine || quote.size() < line.size();
        patch += prefix + quote + '\n';
    };
    if (const auto edits = sparseEdits(left, right, start, leftEnd, rightEnd)) {
        for (const auto &edit : *edits) {
            if (patch.size() + 3 >= patchLimit) return {std::move(patch), true};
            if (edit.insertion) appendLine("+ ", right[edit.index]);
            else appendLine("- ", left[edit.index]);
        }
        return {std::move(patch), clippedLine};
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
            appendLine("- ", left[start+i++]);
        } else {
            appendLine("+ ", right[start+j++]);
        }
    }
    return {std::move(patch), true};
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

JsonValue sourceSnapshot(const SubmissionVersion &version) {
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
        citation["ref"] = "S" + std::to_string(citations.size() + 1);
        citation["line"] = Json::UInt64(index + 1);
        citation["quote"] = quote;
        citations.append(std::move(citation));
        truncated = truncated || quote.size() < trimmed.size();
    }
    result["truncated"] = truncated;
    return result;
}

}  // namespace

JsonValue submissionEvidence(const std::vector<SubmissionVersion> &versions, SubmissionEvidenceScope scope) {
    JsonValue result(Json::objectValue);
    const auto ac = std::find_if(versions.begin(), versions.end(),
        [](const SubmissionVersion &version) { return version.verdict == "OK"; });
    result["firstAccepted"] = ac == versions.end() ? JsonValue() : JsonValue(ac->id);
    const bool forModel = scope == SubmissionEvidenceScope::model;
    const auto end = forModel && ac != versions.end() ? std::next(ac) : versions.end();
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
        const auto change = compare(before, after);
        if (change.text.empty()) continue;

        JsonValue diff(Json::objectValue);
        diff["before"] = before.id;
        diff["after"] = after.id;
        diff["diff"] = change.text;
        diff["truncated"] = change.truncated;
        auto &citations = diff["citations"];
        citations = JsonValue(Json::arrayValue);
        std::istringstream patch(change.text);
        int removed = 0;
        int added = 0;
        for (std::string line; std::getline(patch, line);) {
            if (line.size() < 3 || (line[0] != '-' && line[0] != '+')) continue;
            auto &count = line[0] == '-' ? removed : added;
            if (count >= 5) continue;
            const auto quote = utf8Prefix(line.substr(2), 150);
            if (quote.find_first_not_of(" \t") == std::string::npos) continue;
            ++count;
            JsonValue citation(Json::objectValue);
            citation["ref"] = "C" + std::to_string(++citationIndex);
            citation["side"] = line.substr(0, 1);
            citation["submissionId"] = line[0] == '-' ? before.id : after.id;
            citation["quote"] = quote;
            citations.append(std::move(citation));
        }
        comparable = comparable || !citations.empty();
        diffs.append(std::move(diff));
    }
    result["hasComparableDiff"] = comparable;
    if (!comparable) {
        const SubmissionVersion *source = nullptr;
        if (forModel) {
            if (!versions.empty() && usable(versions.front())) source = &versions.front();
        } else {
            auto latest = std::find_if(versions.rbegin(), versions.rend(), [](const SubmissionVersion &version) {
                return version.verdict == "OK" && usable(version);
            });
            if (latest == versions.rend()) latest = std::find_if(versions.rbegin(), versions.rend(), usable);
            if (latest != versions.rend()) source = &*latest;
        }
        if (source) {
            auto snapshot = sourceSnapshot(*source);
            if (!snapshot["citations"].empty()) {
                result["sourceSnapshot"] = std::move(snapshot);
            }
        }
    }
    for (auto version = versions.begin(); version != end; ++version) timeline.append(row(*version));
    result["timeline"] = std::move(timeline);
    result["adjacentDiffs"] = std::move(diffs);
    return result;
}
