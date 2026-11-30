#include "submission_evidence.h"

#include <algorithm>
#include <set>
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
    std::size_t before;
    std::size_t after;
    int edits;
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

Diff compare(const std::vector<SubmissionVersion> &versions, std::size_t after) {
    const auto left = lines(versions[after - 1].source);
    const auto right = lines(versions[after].source);
    std::size_t start = 0;
    while (start < left.size() && start < right.size() && left[start] == right[start]) ++start;
    auto leftEnd = left.size();
    auto rightEnd = right.size();
    while (leftEnd > start && rightEnd > start && left[leftEnd - 1] == right[rightEnd - 1]) {
        --leftEnd;
        --rightEnd;
    }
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
    std::string patch;
    if (start > 0 && (ln || rn)) patch = "  " + left[start - 1] + '\n';
    int changes = 0;
    for (std::size_t i = 0, j = 0; (i < ln || j < rn) && patch.size() < 4200;) {
        if (i < ln && j < rn && left[start+i] == right[start+j]) {
            ++i;
            ++j;
        } else if (j == rn || (i < ln && lcs[i+1][j] >= lcs[i][j+1])) {
            patch += "- " + left[start+i++] + '\n';
            ++changes;
        } else {
            patch += "+ " + right[start+j++] + '\n';
            ++changes;
        }
    }
    return {after - 1, after, changes, std::move(patch),
            ln < leftEnd - start || rn < rightEnd - start || changes < static_cast<int>(ln + rn - 2*lcs[0][0])};
}

JsonValue row(const SubmissionVersion &version) {
    JsonValue value(Json::objectValue);
    value["id"] = version.id;
    value["time"] = Json::Int64(version.time);
    value["verdict"] = version.verdict.empty() ? JsonValue() : JsonValue(version.verdict);
    value["language"] = version.language;
    value["hasSource"] = !version.source.empty();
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

JsonValue submissionEvidence(const std::vector<SubmissionVersion> &versions) {
    JsonValue result(Json::objectValue);
    result["total"] = Json::UInt64(versions.size());
    result["withSource"] = Json::UInt64(std::count_if(versions.begin(), versions.end(),
        [](const SubmissionVersion &version) { return !version.source.empty(); }));
    JsonValue timeline(Json::arrayValue);
    JsonValue excerpts(Json::arrayValue);
    JsonValue diffs(Json::arrayValue);
    const auto ac = std::find_if(versions.begin(), versions.end(),
        [](const SubmissionVersion &version) { return version.verdict == "OK"; });
    const auto acIndex = static_cast<std::size_t>(std::distance(versions.begin(), ac));
    result["firstAccepted"] = ac == versions.end() ? JsonValue() : JsonValue(ac->id);
    const auto first = std::find_if(versions.begin(), versions.end(),
        [](const SubmissionVersion &version) { return usable(version); });
    const auto firstIndex = static_cast<std::size_t>(std::distance(versions.begin(), first));
    std::vector<Diff> comparisons;
    const auto end = ac == versions.end() ? versions.size() : acIndex + 1;
    for (std::size_t index = 1; index < end; ++index) {
        if (index > 8 && index + 24 < end) continue;
        const auto &a = versions[index-1];
        const auto &b = versions[index];
        if (a.language == b.language && usable(a) && usable(b) && a.source != b.source) {
            auto change = compare(versions, index);
            if (change.edits) comparisons.push_back(std::move(change));
        }
    }
    std::set<std::size_t> selected;
    int citationIndex = 0;
    bool comparable = false;
    if (!comparisons.empty()) {
        const auto biggest = std::max_element(comparisons.begin(), comparisons.end(),
            [](const Diff &a, const Diff &b) { return a.edits < b.edits; });
        std::vector<const Diff *> important{&comparisons.back()};
        if (&*biggest != important.front()) important.insert(important.begin(), &*biggest);
        for (const auto *change : important) {
            selected.insert(change->before);
            selected.insert(change->after);
            JsonValue diff(Json::objectValue);
            diff["before"] = versions[change->before].id;
            diff["after"] = versions[change->after].id;
            diff["diff"] = utf8Prefix(change->text, important.size() > 1 ? 730 : 1450);
            diff["truncated"] = change->truncated || diff["diff"].asString().size() < change->text.size();
            diff["citations"] = JsonValue(Json::arrayValue);
            std::istringstream patch(diff["diff"].asString());
            bool removed = false;
            bool added = false;
            for (std::string line; std::getline(patch, line) && diff["citations"].size() < 10;) {
                if (line.size() < 3 || line[1] != ' ' || (line[0] != '-' && line[0] != '+')) continue;
                const auto quote = utf8Prefix(line.substr(2), 150);
                if (quote.find_first_not_of(" \t") == std::string::npos) continue;
                JsonValue citation(Json::objectValue);
                citation["ref"] = "C" + std::to_string(++citationIndex);
                citation["side"] = line.substr(0, 1);
                citation["submissionId"] = line[0] == '-' ? diff["before"] : diff["after"];
                citation["quote"] = quote;
                diff["citations"].append(std::move(citation));
                removed = removed || line[0] == '-';
                added = added || line[0] == '+';
            }
            comparable = comparable || (removed && added);
            diffs.append(std::move(diff));
        }
    }
    result["hasComparableDiff"] = comparable;
    if (!comparable) {
        auto source = std::find_if(versions.rbegin(), versions.rend(), [](const SubmissionVersion &version) {
            return version.verdict == "OK" && usable(version);
        });
        if (source == versions.rend()) source = std::find_if(versions.rbegin(), versions.rend(), usable);
        if (source != versions.rend()) {
            auto snapshot = sourceSnapshot(*source);
            if (!snapshot["citations"].empty()) {
                selected.insert(static_cast<std::size_t>(std::distance(versions.begin(), source.base()) - 1));
                result["sourceSnapshot"] = std::move(snapshot);
            }
        }
    }
    for (const auto index : {firstIndex, acIndex}) {
        if (index < versions.size() && usable(versions[index]) &&
            (excerpts.empty() || excerpts[0]["id"].asString() != versions[index].id)) {
            selected.insert(index);
            JsonValue entry(Json::objectValue);
            entry["id"] = versions[index].id;
            entry["role"] = index == acIndex ? "firstAccepted" :
                (index == 0 ? "firstSubmission" : "earliestAvailableSource");
            entry["excerpt"] = utf8Prefix(versions[index].source, 350);
            entry["truncated"] = entry["excerpt"].asString().size() < versions[index].source.size();
            excerpts.append(std::move(entry));
        }
    }
    if (ac != versions.end()) selected.insert(acIndex);
    for (std::size_t index = 0; index < versions.size(); ++index) {
        if (index < 3 || index + 5 >= versions.size() || selected.count(index)) {
            timeline.append(row(versions[index]));
        }
    }
    result["timeline"] = std::move(timeline);
    result["sourceExcerpts"] = std::move(excerpts);
    result["adjacentDiffs"] = std::move(diffs);
    return result;
}
