#include "review_variants.h"

namespace review_variants {
namespace {

// A bad optional recommendation must never invalidate an evidenced diagnosis.
// Resolve only an offered reference for this exact skill, never a model-supplied ID.
JsonValue checkedVariant(const JsonValue &proposal, const JsonValue &options, const std::string &skill) {
    if (!proposal.isObject() || !proposal["ref"].isString()) return {};
    for (const auto *field : {"reason", "task"}) {
        if (!proposal[field].isString()) return {};
        const auto text = proposal[field].asString();
        if (text.find_first_not_of(" \t\r\n") == std::string::npos || text.size() > 480 ||
            text.find_first_of("{};\r\n") != std::string::npos || text.find('`') != std::string::npos ||
            text.find('\0') != std::string::npos) return {};
    }
    for (const auto &option : options) {
        if (option["ref"] != proposal["ref"] || option["skillKey"] != skill) continue;
        JsonValue variant;
        variant["problemId"] = option["problemId"];
        variant["reason"] = proposal["reason"];
        variant["task"] = proposal["task"];
        return variant;
    }
    return {};
}

}  // namespace

void preparePrompt(JsonValue &modelInput, JsonValue &schema, std::string &rules) {
    if (!modelInput.isMember("variantOptions")) return;
    auto &variant = schema["properties"]["variant"];
    variant = decodeJson(R"({
        "type":"object","additionalProperties":false,"required":["ref","reason","task"],
        "properties":{"ref":{"type":"string"},"reason":{"type":"string","maxLength":120},
                      "task":{"type":"string","maxLength":120}}
    })");
    for (auto &option : modelInput["variantOptions"]) {
        option.removeMember("problemId");
        variant["properties"]["ref"]["enum"].append(option["ref"]);
    }
    schema["properties"]["alternateVariant"] = variant;
    rules += "\n先独立完成诊断，再看 variantOptions。它只是部分可选变式，不是证据，不得据此改变诊断或限制考点。"
        "practice 仍针对原题，不要出现候选编号。只有 diagnosis 且有相同 skillKey 的合适变式时，"
        "比较各题的 rationale、requirement 和 mistake，优先选能复现本次具体失误、检验同一关键操作的一题，返回 variant。"
        "ref 照抄该题的 V 编号，reason 说明原卡点和变式的具体联系，task 写一道仅针对变式、可独立验证的检查任务。"
        "各用一句中文，不写代码、编号或完整解法，不猜测题意。若另有同考点且适合检验同一困难的不同变式，可按同样格式填写 alternateVariant，作为首选已做过时的备选。没有合适的题就省略对应字段。";
}

void resolve(JsonValue &decision, const JsonValue &response, const JsonValue &options) {
    const auto skill = decision["skillKey"].asString();
    for (const auto *field : {"variant", "alternateVariant"}) {
        auto pick = checkedVariant(response[field], options, skill);
        if (pick.isNull()) continue;
        if (!decision.isMember("variant")) decision["variant"] = std::move(pick);
        else if (decision["variant"]["problemId"] != pick["problemId"])
            decision["alternateVariant"] = std::move(pick);
    }
}

}  // namespace review_variants
