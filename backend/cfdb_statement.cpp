#include "problem_statement.h"

#include <set>

namespace {
constexpr std::string_view whitespace = " \t\n\r";

bool valid(const std::string &s) {
    return s.size() <= 48000 && s.find('\0') == std::string::npos &&
           s.find_first_not_of(whitespace) != std::string::npos;
}

// Only render known text nodes. Older math_inline nodes can flatten 10^5
// into 105, so reject them instead of inferring missing exponents or indices.
bool append(const JsonValue &node, std::string &out) {
    const auto &kind = node["kind"];
    if (kind == "text" || kind == "code_inline") {
        if (!node["text"].isString() || node.isMember("children")) return false;
        out += node["text"].asString();
    } else {
        if (kind != "paragraph" && kind != "container" && kind != "link" &&
            kind != "list" && kind != "list_item") return false;
        if (!node["children"].isArray() || node.isMember("text")) return false;
        if (kind == "list_item") out += "- ";
        for (const auto &child : node["children"]) if (!append(child, out)) return false;
        if (kind == "paragraph" || kind == "list_item") out += '\n';
    }
    return out.size() <= 48000;
}

bool heading(const JsonValue &node, const std::string &name) {
    return node["kind"] == "heading" && node["children"].isArray() && node["children"].size() == 1 &&
           node["children"][0]["kind"] == "text" && node["children"][0]["text"] == name;
}

bool sampleText(const JsonValue &part, bool input, JsonValue &example) {
    const auto &children = part["children"];
    if (part["kind"] != "section" || part["attrs"]["role"] != (input ? "sample_input" : "sample_output") ||
        !children.isArray() || children.size() != 2 || !heading(children[0], input ? "Input" : "Output") ||
        children[1]["kind"] != "code_block" || !children[1]["text"].isString()) return false;
    auto text = children[1]["text"].asString();
    if (!valid(text)) return false;
    // Remove only the surrounding HTML line breaks. Keep interior blank lines and indentation.
    text.erase(text.find_last_not_of("\r\n") + 1);
    text.erase(0, text.find_first_not_of("\r\n"));
    example[input ? "input" : "output"] = std::move(text);
    return true;
}

bool samples(const JsonValue &nodes, JsonValue &examples) {
    if (nodes.size() < 2 || (!heading(nodes[0], "Example") && !heading(nodes[0], "Examples"))) return false;
    for (Json::ArrayIndex i = 1; i < nodes.size(); ++i) {
        const auto &sample = nodes[i];
        const auto &pair = sample["children"];
        JsonValue example;
        if (sample["kind"] != "section" || sample["attrs"]["role"] != "sample" ||
            !pair.isArray() || pair.size() != 2 || !sampleText(pair[0], true, example) ||
            !sampleText(pair[1], false, example)) return false;
        examples.append(std::move(example));
    }
    return true;
}

JsonValue extract(const JsonValue &data, std::int64_t contest, const std::string &index, const std::string &title) {
    const auto id = std::to_string(contest);
    const auto url = "https://codeforces.com/contest/" + id + "/problem/" + index;
    const auto &doc = data["document"];
    if (data["schema"] != 2 || data["contentKind"] != "statement" || data["sourceKind"] != "html" ||
        data["contestId"] != id || data["index"] != index || data["problemCode"] != id + index ||
        data["sourceUrl"] != url || !data["assets"].isArray() || !data["assets"].empty() ||
        !data["diagnostics"].isArray() || !data["diagnostics"].empty() ||
        doc["kind"] != "document" || !doc["children"].isArray()) return {};

    JsonValue result;
    std::set<std::string> seen;
    for (const auto &section : doc["children"]) {
        const auto role = section["attrs"]["role"].asString();
        const auto &nodes = section["children"];
        if (!seen.insert(role).second || !nodes.isArray() || nodes.empty()) return {};
        if (role == "title") {
            if (!heading(section, index + ". " + title)) return {};
            continue;
        }
        const bool limit = role == "time_limit" || role == "memory_limit";
        if (section["kind"] != (limit ? "container" : "section")) return {};
        if (role == "samples") {
            if (!samples(nodes, result["examples"])) return {};
            continue;
        }
        const char *key;
        const char *label = nullptr;
        if (role == "body") key = "description";
        else if (role == "input_specification") { key = "input"; label = "Input"; }
        else if (role == "output_specification") { key = "output"; label = "Output"; }
        else if (role == "note") { key = "note"; label = "Note"; }
        else if (role == "time_limit") key = "time-limit";
        else if (role == "memory_limit") key = "memory-limit";
        else return {};
        if (label && !heading(nodes[0], label)) return {};
        std::string text;
        for (Json::ArrayIndex i = label ? 1 : 0; i < nodes.size(); ++i)
            if (!append(nodes[i], text)) return {};
        if (!valid(text) || (limit && text.size() > 300) || text.find("![") != std::string::npos ||
            text.find("<img") != std::string::npos || text.find("<svg") != std::string::npos ||
            text.find("\\includegraphics") != std::string::npos) return {};
        text.erase(text.find_last_not_of(whitespace) + 1);
        result[key] = std::move(text);
    }
    for (const auto *role : {"title","body","input_specification","output_specification","samples"})
        if (!seen.count(role)) return {};
    result["source"] = "cfdb";
    result["url"] = url;
    return result;
}
}  // namespace

JsonValue parseCfdbStatement(std::string_view json, std::int64_t contest,
                             const std::string &index, const std::string &title) {
    if (json.empty() || json.size() > 2 * 1024 * 1024) return {};
    Json::CharReaderBuilder options;
    Json::CharReaderBuilder::strictMode(&options.settings_);
    options["stackLimit"] = 64;
    options["rejectDupKeys"] = true;
    options["failIfExtra"] = true;
    const std::unique_ptr<Json::CharReader> reader(options.newCharReader());
    JsonValue data;
    try {
        if (!reader->parse(json.data(), json.data() + json.size(), &data, nullptr)) return {};
        return extract(data, contest, index, title);
    } catch (const Json::Exception &) { return {}; }
}
