#include "review_citations.h"

#include <algorithm>
#include <set>

namespace review {
namespace {

JsonValue reportEvidence(const JsonValue &reports) {
    JsonValue evidence(Json::arrayValue);
    if (reports.isMember("reflectionRef")) {
        JsonValue item(Json::objectValue);
        item["ref"] = reports["reflectionRef"];
        item["quote"] = reports["reflection"];
        item["source"] = "reflection";
        evidence.append(std::move(item));
    }
    for (const auto &answer : reports["answers"]) {
        if (!answer.isMember("ref")) continue;
        JsonValue item(Json::objectValue);
        item["ref"] = answer["ref"];
        item["quote"] = answer["answer"];
        item["source"] = "answer";
        evidence.append(std::move(item));
    }
    return evidence;
}

bool quoteExists(const std::vector<SubmissionVersion> &versions, const std::string &id, const std::string &quote) {
    const auto match = std::find_if(versions.begin(), versions.end(),
        [&](const SubmissionVersion &version) { return version.id == id; });
    return match != versions.end() && !quote.empty() && match->source.find(quote) != std::string::npos;
}

bool supportsSkill(const JsonValue &result, const JsonValue &evidence) {
    const auto &reason = result["skillReason"];
    const auto &refs = result["skillEvidenceRefs"];
    return reason.isString() && reason.asString().find_first_not_of(" \t\r\n") != std::string::npos &&
        refs.isArray() && !refs.empty() &&
        std::all_of(refs.begin(), refs.end(), [&](const JsonValue &ref) {
            return ref.isString() && std::any_of(evidence.begin(), evidence.end(), [&](const JsonValue &entry) {
                return entry["ref"] == ref;
            });
        });
}

struct FullSources {
    const SubmissionVersion *first = nullptr;
    const SubmissionVersion *accepted = nullptr;
};

FullSources fullSources(const Material &material) {
    const auto &submissions = material.input["truth"]["submissions"];
    const auto &timeline = submissions["timeline"];
    const auto at = [&](Json::ArrayIndex index) -> const SubmissionVersion * {
        if (!timeline[index]["hasSource"].asBool()) return nullptr;
        const auto &version = material.versions.at(index);
        if (timeline[index]["id"] != version.id) throw ApiError(500, "复盘源码与提交记录不一致");
        return &version;
    };
    FullSources sources;
    if (!timeline.empty()) {
        sources.first = at(0);
        if (!submissions["firstAccepted"].isNull()) sources.accepted = at(timeline.size() - 1);
    }
    return sources;
}

constexpr const char *lineRefs[] = {"L1", "L2", "L3", "L4"};

// Offer extra references only for code that wasn't fully indexed by the
// bounded snapshots. Never send additional versions to enable a citation.
JsonValue quotableIds(const Material &material, const FullSources &sources) {
    JsonValue ids(Json::arrayValue);
    if (!material.cloud) return ids;
    const auto &submissions = material.input["truth"]["submissions"];
    if (sources.first && submissions["sourceSnapshot"]["truncated"] == true) ids.append(sources.first->id);
    if (sources.accepted && sources.first != sources.accepted && submissions["acceptedSnapshot"]["truncated"] == true)
        ids.append(sources.accepted->id);
    return ids;
}

void addLineSchema(JsonValue &schema, JsonValue &refs, const JsonValue &ids, std::string &rules) {
    if (ids.empty()) return;
    auto &quotes = schema["properties"]["lineQuotes"];
    quotes = decodeJson(R"({"type":"object","additionalProperties":false,"properties":{}})");
    auto field = decodeJson(R"({
        "type":"object","additionalProperties":false,"required":["submissionId","quote"],
        "properties":{"submissionId":{"type":"string"},"quote":{"type":"string","maxLength":240}}
    })");
    field["properties"]["submissionId"]["enum"] = ids;
    for (const auto *ref : lineRefs) {
        refs.append(ref);
        quotes["properties"][ref] = field;
    }
    rules += "\n优先引用现有编号。若关键代码未被节选覆盖，可在 lineQuotes 中为完整源码里的单行原文定义 L1 至 L4，"
        "每项填写 submissionId 和 quote。原文必须在该提交中唯一出现，可去掉首尾空白，保留内部空格，不要加行号或改写。"
        "将对应的 L 编号加入 evidenceRefs，选考点时也可在 skillEvidenceRefs 中引用。没有额外引文就省略 lineQuotes。";
}

void resolveLines(const Material &material, const JsonValue &response, std::set<std::string> &requested,
                  JsonValue &evidence, std::string &comparison) {
    if (std::none_of(std::begin(lineRefs), std::end(lineRefs), [&](const char *ref) { return requested.count(ref); }))
        return;
    const auto sources = fullSources(material);
    const auto ids = quotableIds(material, sources);
    const auto &quotes = response["lineQuotes"];
    const auto invalid = [] { return ApiError(502, "无法在本次发送的完整源码中唯一定位模型引用的代码，本次分析未采用。"); };
    for (const auto *ref : lineRefs) {
        if (!requested.erase(ref)) continue;
        if (!quotes.isObject() || !quotes[ref].isObject()) throw invalid();
        const auto &item = quotes[ref];
        const auto &id = item["submissionId"];
        if (!id.isString() || std::find(ids.begin(), ids.end(), id) == ids.end() || !item["quote"].isString())
            throw invalid();
        const auto &version = sources.first && id == sources.first->id ? *sources.first : *sources.accepted;
        auto quote = item["quote"].asString();
        const auto start = quote.find_first_not_of(" \t");
        if (start == std::string::npos || quote.find_first_of("\r\n") != std::string::npos ||
            quote.find('\0') != std::string::npos) throw invalid();
        quote = quote.substr(start, quote.find_last_not_of(" \t") - start + 1);
        if (std::count_if(quote.begin(), quote.end(), [](unsigned char c) { return (c & 0xc0) != 0x80; }) > 240)
            throw invalid();
        const auto &source = version.source;
        const auto offset = source.find(quote);
        if (offset == std::string::npos || source.find(quote, offset + 1) != std::string::npos) throw invalid();

        JsonValue entry;
        entry["ref"] = ref;
        entry["submissionId"] = version.id;
        entry["line"] = Json::UInt64(1 + std::count(source.begin(), source.begin() + offset, '\n'));
        entry["quote"] = source.substr(offset, quote.size());
        evidence.append(std::move(entry));
        comparison += "已核对提交 #" + version.id + " 的源码。";
    }
}

}  // namespace

bool prepareCitations(const Material &material, JsonValue &modelInput, JsonValue &schema, std::string &rules) {
    const auto &input = material.input;
    JsonValue refs(Json::arrayValue);
    auto &submissions = modelInput["truth"]["submissions"];
    const auto sources = fullSources(material);
    if (sources.first) {
        auto &first = submissions["firstSubmissionSource"];
        first["submissionId"] = sources.first->id;
        first["source"] = sources.first->source;
    }
    if (sources.accepted) {
        auto &ac = submissions["firstAcceptedSource"];
        ac["submissionId"] = sources.accepted->id;
        if (sources.first == sources.accepted) ac["sameAsFirstSubmission"] = true;
        else ac["source"] = sources.accepted->source;
    }
    for (auto &diff : submissions["adjacentDiffs"]) {
        for (auto &citation : diff["citations"]) {
            refs.append(citation["ref"]);
            citation.removeMember("submissionId");
        }
    }
    for (const auto *key : {"sourceSnapshot", "acceptedSnapshot"})
        for (const auto &citation : input["truth"]["submissions"][key]["citations"]) refs.append(citation["ref"]);
    for (const auto &citation : reportEvidence(input["userReport"])) refs.append(citation["ref"]);
    addLineSchema(schema, refs, quotableIds(material, sources), rules);
    for (const auto *name : {"evidenceRefs", "skillEvidenceRefs"}) {
        auto &field = schema["properties"][name];
        if (material.cloud || refs.empty()) field["maxItems"] = refs.size();
        if (!refs.empty()) field["items"]["enum"] = refs;
    }
    return !refs.empty();
}

CitationSummary resolveCitations(const Material &material, const JsonValue &response, JsonValue &result) {
    const auto &input = material.input;
    const auto &versions = material.versions;
    const auto &answers = input["userReport"]["answers"];
    const auto &submissions = input["truth"]["submissions"];
    const bool comparable = submissions["hasComparableDiff"].asBool();
    if (!result["evidenceRefs"].isArray())
        throw ApiError(502, "模型未按要求返回证据编号列表，本次分析未完成。");
    if (result["evidenceRefs"].empty())
        throw ApiError(502, "模型给出了诊断，但没有引用任何证据，无法核对本次判断。");
    // Check every distinct reference, even if the model exceeded the prompt's
    // suggested length. Never truncate away a bad reference or a skill citation.
    std::set<std::string> requested;
    for (const auto &ref : result["evidenceRefs"]) {
        if (!ref.isString() || ref.asString().empty())
            throw ApiError(502, "模型返回的证据编号格式有误，本次分析未完成。");
        requested.insert(ref.asString());
    }
    JsonValue evidence(Json::arrayValue);
    std::string comparison;
    if (comparable) {
        for (const auto &diff : submissions["adjacentDiffs"]) {
            const auto evidenceCount = evidence.size();
            for (const auto &entry : diff["citations"]) {
                if (!requested.erase(entry["ref"].asString())) continue;
                if (!quoteExists(versions, entry["submissionId"].asString(), entry["quote"].asString())) {
                    throw ApiError(502, "无法核实诊断引用对应的提交源码。");
                }
                evidence.append(entry);
            }
            if (evidence.size() == evidenceCount) continue;
            comparison += (comparison.empty() ? "已核对提交 #" : "、#") + diff["before"].asString() +
                " 与 #" + diff["after"].asString();
        }
        if (!comparison.empty()) comparison += " 的相邻源码改动，见下方引文。";
    }
    for (const auto *key : {"sourceSnapshot", "acceptedSnapshot"}) {
        const auto &snapshot = submissions[key];
        const auto before = evidence.size();
        for (auto entry : snapshot["citations"]) {
            if (!requested.erase(entry["ref"].asString())) continue;
            const auto id = snapshot["submissionId"].asString();
            if (!quoteExists(versions, id, entry["quote"].asString())) {
                throw ApiError(502, "无法核实诊断引用对应的提交源码。");
            }
            entry["submissionId"] = id;
            evidence.append(std::move(entry));
        }
        if (evidence.size() > before) {
            comparison += (snapshot["verdict"].asString() == "OK" ? "已核对通过版本 #" : "已核对提交 #") +
                snapshot["submissionId"].asString() + " 的源码。";
        }
    }
    resolveLines(material, response, requested, evidence, comparison);
    const auto sourceQuotes = evidence.size();
    for (const auto &entry : reportEvidence(input["userReport"])) {
        if (requested.erase(entry["ref"].asString())) {
            evidence.append(entry);
        }
    }
    if (!requested.empty()) throw ApiError(502, "模型引用了本次分析材料中不存在的证据编号，无法核对本次判断。");
    const bool reportOnly = sourceQuotes == 0;
    if (reportOnly) {
        if (!answers.empty() && std::none_of(evidence.begin(), evidence.end(), [&](const JsonValue &entry) {
                return entry["ref"] == answers[answers.size()-1]["ref"];
            })) throw ApiError(502, "模型未引用你最新的回答，无法核对本次判断。");
        comparison = "建议依据你的复盘。";
    } else if (evidence.size() > sourceQuotes) {
        comparison += comparable ? "诊断还参考了你的复盘。" : "此前的尝试以你的复盘为依据。";
    }
    const auto &skillRefs = result["skillEvidenceRefs"];
    // A general observation about a source line cannot validate an unrelated
    // skill supported only by the user's earlier, possibly corrected, answer.
    const bool skillHasSource = skillRefs.isArray() && std::any_of(evidence.begin(), evidence.end(),
        [&](const JsonValue &entry) {
            return entry.isMember("submissionId") &&
                std::find(skillRefs.begin(), skillRefs.end(), entry["ref"]) != skillRefs.end();
        });
    const bool targetReportOnly = result["skillKey"].asString().empty() ? reportOnly : !skillHasSource;
    const bool hasSkillEvidence = supportsSkill(result, evidence) &&
        (skillHasSource || answers.empty() ||
         std::find(skillRefs.begin(), skillRefs.end(), answers[answers.size()-1]["ref"]) != skillRefs.end());
    result["evidence"] = std::move(evidence);
    return {targetReportOnly, hasSkillEvidence, std::move(comparison)};
}

}  // namespace review
