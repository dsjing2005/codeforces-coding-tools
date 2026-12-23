#include "review_statement.h"
#include "submission_evidence.h"

#include <algorithm>
#include <array>

namespace review {
namespace {
struct Section {
    const char *key;
    std::string text;
    std::size_t budget;
};

// Keep trailing bounds and guarantees. Never join two fragments as if they
// were adjacent, or start the suffix inside a UTF-8 code point.
std::string excerptText(const Section &part) {
    const std::string marker = "\n[…中间内容已省略…]\n";
    const auto available = part.budget - marker.size();
    auto prefix = utf8Prefix(part.text, available * 2 / 3);
    auto start = part.text.size() - (available - prefix.size());
    while (start < part.text.size() && (static_cast<unsigned char>(part.text[start]) & 0xc0) == 0x80)
        ++start;
    return prefix + marker + part.text.substr(start);
}
}  // namespace

JsonValue statementExcerpt(const JsonValue &statement, bool cloud) {
    if (statement.isNull()) return {};
    JsonValue excerpt(Json::objectValue);
    for (const auto *key : {"url","time-limit","memory-limit","missingImage","interactive","incomplete","source"})
        if (statement.isMember(key)) excerpt[key] = statement[key];

    // Preserve the per-section allowances, then redistribute unused bytes.
    // Input and output constraints have priority over narrative and notes.
    std::array<Section, 4> parts{{
        {"input", statement["input"].asString(), cloud ? 12000u : 950u},
        {"output", statement["output"].asString(), cloud ? 6000u : 400u},
        {"description", statement["description"].asString(), cloud ? 24000u : 1500u},
        {"note", statement["note"].asString(), cloud ? 6000u : 400u},
    }};
    std::size_t spare = 0;
    for (auto &part : parts) {
        const auto reserved = std::min(part.budget, part.text.size());
        spare += part.budget - reserved;
        part.budget = reserved;
    }
    const auto redistribute = [&] {
        for (auto &part : parts) {
            const auto extra = std::min(spare, part.text.size() - part.budget);
            part.budget += extra;
            spare -= extra;
        }
    };
    redistribute();

    // A partial input paired with an answer for the original input is false
    // evidence. Skip oversized pairs and keep later examples numbered correctly.
    const auto &examples = statement["examples"];
    auto &samples = excerpt["examples"];
    samples = JsonValue(Json::arrayValue);
    spare += cloud ? 30000u : 720u;
    for (Json::ArrayIndex i = 0; i < examples.size() && samples.size() < (cloud ? 10u : 2u); ++i) {
        const auto &example = examples[i];
        const auto bytes = example["input"].asString().size() + example["output"].asString().size();
        if (bytes > spare) continue;
        spare -= bytes;
        JsonValue sample(Json::objectValue);
        sample["input"] = example["input"];
        sample["output"] = example["output"];
        if (i != samples.size()) sample["sampleNumber"] = i + 1;
        samples.append(std::move(sample));
    }
    if (samples.size() != examples.size()) excerpt["omittedExamples"] = examples.size() - samples.size();
    redistribute();
    for (const auto &part : parts) {
        if (!statement.isMember(part.key)) continue;
        if (part.budget == part.text.size()) excerpt[part.key] = part.text;
        else {
            excerpt[part.key] = excerptText(part);
            excerpt["truncatedFields"].append(part.key);
        }
    }
    excerpt["truncated"] = excerpt.isMember("omittedExamples") || excerpt.isMember("truncatedFields");
    return excerpt;
}
}  // namespace review
