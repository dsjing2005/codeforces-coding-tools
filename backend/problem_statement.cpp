#include "problem_statement.h"

#include <charconv>
#include <optional>

namespace {

constexpr std::string_view whitespace = " \t\r\n\f";

struct Tag {
    std::size_t start;
    std::size_t end;
    std::string_view name;
    std::string_view attributes;
    bool closing;
    std::string_view rawText{};
};

std::optional<Tag> nextTag(std::string_view html, std::size_t from) {
    const auto start = html.find('<', from);
    if (start == std::string_view::npos) return {};
    if (html.substr(start, 4) == "<!--") {
        const auto end = html.find("-->", start + 4);
        return Tag{start, end == std::string_view::npos ? html.size() : end + 3, {}, {}, false};
    }
    const bool closing = html.substr(start, 2) == "</";
    const auto first = start + (closing ? 2 : 1);
    if (first >= html.size() || html[first] < 'a' || html[first] > 'z') {
        return Tag{start, start + 1, {}, {}, false};
    }
    const auto nameEnd = html.find_first_of(" \t\r\n/>", first);
    if (nameEnd == std::string_view::npos) return {};
    char quote = 0;
    for (auto i = nameEnd; i < html.size(); ++i) {
        const char c = html[i];
        if (quote) {
            if (c == quote) quote = 0;
        } else if (c == '\'' || c == '"') {
            quote = c;
        } else if (c == '>') {
            const auto name = html.substr(first, nameEnd - first);
            // HTML-like strings in JavaScript and CSS are not part of the document tree.
            if (!closing && (name == "script" || name == "style")) {
                const auto close = name == "script" ? "</script>" : "</style>";
                const auto end = html.find(close, i + 1);
                if (end == std::string_view::npos) return {};
                return Tag{start, end + std::string_view(close).size(), name,
                           html.substr(nameEnd, i - nameEnd), false, html.substr(i + 1, end - i - 1)};
            }
            return Tag{start, i + 1, name,
                       html.substr(nameEnd, i - nameEnd), closing};
        }
    }
    return {};
}

// Consume whole attribute values so strings such as data-note=' class="input"'
// cannot masquerade as an attribute on the surrounding tag.
std::string_view attribute(std::string_view attributes, std::string_view key) {
    auto pos = attributes.find_first_not_of(whitespace);
    while (pos != std::string_view::npos) {
        const auto end = attributes.find_first_of("= \t\r\n\f", pos);
        if (end == std::string_view::npos || end == pos) return {};
        const auto name = attributes.substr(pos, end - pos);
        pos = attributes.find_first_not_of(whitespace, end);
        if (pos == std::string_view::npos || attributes[pos] != '=') continue;
        pos = attributes.find_first_not_of(whitespace, pos + 1);
        if (pos == std::string_view::npos) return {};
        const auto quote = attributes[pos];
        const bool quoted = quote == '"' || quote == '\'';
        if (quoted) ++pos;
        const auto stop = quoted ? attributes.find(quote, pos) : attributes.find_first_of(whitespace, pos);
        if (quoted && stop == std::string_view::npos) return {};
        if (name == key) return attributes.substr(pos, stop - pos);
        if (stop == std::string_view::npos) return {};
        pos = attributes.find_first_not_of(whitespace, stop + 1);
    }
    return {};
}

bool hasClass(std::string_view attributes, std::string_view name) {
    const auto classes = attribute(attributes, "class");
    for (auto first = classes.find_first_not_of(whitespace); first != std::string_view::npos;) {
        const auto last = classes.find_first_of(whitespace, first);
        if (classes.substr(first, last - first) == name) return true;
        if (last == std::string_view::npos) break;
        first = classes.find_first_not_of(whitespace, last);
    }
    return false;
}

std::string_view luoguContext(std::string_view html) {
    std::optional<std::string_view> data;
    for (auto tag = nextTag(html, 0); tag; tag = nextTag(html, tag->end)) {
        if (tag->name == "script" && !tag->closing &&
            attribute(tag->attributes, "id") == "lentille-context") {
            if (data || attribute(tag->attributes, "type") != "application/json") return {};
            data = tag->rawText;
        }
    }
    return data.value_or(std::string_view{});
}

struct Block {
    std::size_t start;
    std::size_t end;
    std::string_view contents;
};

std::optional<Block> findBlock(std::string_view html, std::string_view name, std::string_view css = {},
                               std::size_t from = 0) {
    for (auto tag = nextTag(html, from); tag; tag = nextTag(html, tag->end)) {
        if (tag->closing || tag->name != name || (!css.empty() && !hasClass(tag->attributes, css))) continue;
        int depth = 1;
        for (auto next = nextTag(html, tag->end); next; next = nextTag(html, next->end)) {
            if (next->name == name) {
                depth += next->closing ? -1 : 1;
                if (!depth) {
                    return Block{tag->start, next->end, html.substr(tag->end, next->start - tag->end)};
                }
            }
        }
        break;
    }
    return {};
}

std::optional<Block> uniqueDiv(std::string_view html, std::string_view css) {
    const auto block = findBlock(html, "div", css);
    // Search inside the first match too. An embedded second statement or
    // header would otherwise be merged into the description.
    if (!block || findBlock(block->contents, "div", css) || findBlock(html, "div", css, block->end))
        return {};
    return block;
}

void appendUtf8(std::string &text, unsigned value) {
    if (value < 0x80) {
        text += static_cast<char>(value);
    } else if (value < 0x800) {
        text += static_cast<char>(0xc0 | (value >> 6));
        text += static_cast<char>(0x80 | (value & 0x3f));
    } else if (value < 0x10000) {
        text += static_cast<char>(0xe0 | (value >> 12));
        text += static_cast<char>(0x80 | ((value >> 6) & 0x3f));
        text += static_cast<char>(0x80 | (value & 0x3f));
    } else {
        text += static_cast<char>(0xf0 | (value >> 18));
        text += static_cast<char>(0x80 | ((value >> 12) & 0x3f));
        text += static_cast<char>(0x80 | ((value >> 6) & 0x3f));
        text += static_cast<char>(0x80 | (value & 0x3f));
    }
}

void appendText(std::string &output, std::string_view text) {
    for (std::size_t i = 0; i < text.size(); ++i) {
        if (text[i] == '&') {
            const auto entity = text.substr(i + 1, 12);
            const auto end = entity.find(';');
            if (end != std::string_view::npos) {
                const auto name = entity.substr(0, end);
                unsigned code = 0;
                if (name == "amp") code = '&';
                else if (name == "lt") code = '<';
                else if (name == "gt") code = '>';
                else if (name == "quot") code = '"';
                else if (name == "apos") code = '\'';
                else if (name == "nbsp") code = ' ';
                else if (name == "ndash") code = 0x2013;
                else if (name == "mdash") code = 0x2014;
                else if (name == "times") code = 0xd7;
                else if (name == "le") code = 0x2264;
                else if (name == "ge") code = 0x2265;
                else if (!name.empty() && name.front() == '#') {
                    const bool hex = name.size() > 2 && (name[1] == 'x' || name[1] == 'X');
                    const auto last = name.data() + name.size();
                    const auto result = std::from_chars(name.data() + (hex ? 2 : 1), last, code, hex ? 16 : 10);
                    if (result.ec != std::errc{} || result.ptr != last) code = 0;
                }
                if (code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)) {
                    appendUtf8(output, code);
                    i += end + 1;
                    continue;
                }
            }
        }
        if (text[i] != '\r' && text[i] != '\0') output += text[i];
    }
}

std::string textContent(std::string_view html) {
    std::string output;
    std::size_t from = 0;
    while (const auto tag = nextTag(html, from)) {
        appendText(output, html.substr(from, tag->start - from));
        from = tag->end;
        if (tag->end == tag->start + 1) {
            output += '<';
        } else if (tag->name == "sub" || tag->name == "sup") {
            output += tag->closing ? "}" : tag->name == "sub" ? "_{" : "^{";
        } else if (tag->name == "br") {
            // Consecutive breaks represent empty lines in preformatted samples.
            output += '\n';
        } else if (tag->closing &&
                   (tag->name == "p" || tag->name == "div" || tag->name == "li" || tag->name == "tr")) {
            if (!output.empty() && output.back() != '\n') output += '\n';
        }
    }
    appendText(output, html.substr(from));
    const auto first = output.find_first_not_of(whitespace);
    return first == std::string::npos ? "" : output.substr(first, output.find_last_not_of(whitespace) - first + 1);
}

std::string sectionText(std::string_view html) {
    const auto heading = findBlock(html, "div", "section-title");
    return textContent(heading ? html.substr(heading->end) : html);
}

}  // namespace

JsonValue parseProblemStatement(std::string_view html, const std::string &expectedHeading) {
    const auto outer = uniqueDiv(html, "problem-statement");
    if (!outer) return {};
    const auto statement = outer->contents;
    const auto header = uniqueDiv(statement, "header");
    const auto input = findBlock(statement, "div", "input-specification");
    const auto output = findBlock(statement, "div", "output-specification");
    if (!header || !input || !output || header->end > input->start || input->end > output->start) return {};
    const auto title = uniqueDiv(header->contents, "title");
    if (!title || expectedHeading.empty() || textContent(title->contents) != expectedHeading) return {};

    JsonValue sections(Json::objectValue);
    for (const auto *key : {"time-limit","memory-limit"}) {
        if (const auto limit = findBlock(header->contents,"div",key))
            sections[key] = textContent(limit->contents);
    }
    if (statement.find("<img") != std::string_view::npos || statement.find("<svg") != std::string_view::npos)
        sections["missingImage"] = true;
    if (findBlock(statement,"div","interaction")) sections["interactive"] = true;
    sections["description"] = textContent(statement.substr(header->end, input->start - header->end));
    sections["input"] = sectionText(input->contents);
    sections["output"] = sectionText(output->contents);
    if (sections["description"].asString().empty() || sections["input"].asString().empty() ||
        sections["output"].asString().empty()) return {};
    if (const auto note = findBlock(statement, "div", "note")) {
        const auto text = sectionText(note->contents);
        if (!text.empty()) sections["note"] = text;
    }

    auto &examples = sections["examples"];
    examples = JsonValue(Json::arrayValue);
    const auto sampleTests = findBlock(statement, "div", "sample-tests");
    if (sampleTests) {
        const auto samples = sampleTests->contents;
        auto in = findBlock(samples, "div", "input");
        auto out = findBlock(samples, "div", "output");
        while (in && out) {
            // An orphaned input must never be paired with the next example's output.
            if (out->start < in->end) {
                sections["incomplete"] = true;
                out = findBlock(samples, "div", "output", out->end);
                continue;
            }
            auto next = findBlock(samples, "div", "input", in->end);
            if (next && next->start < out->end) {
                sections["incomplete"] = true;
                in = next;
                continue;
            }
            const auto inputPre = findBlock(in->contents, "pre");
            const auto outputPre = findBlock(out->contents, "pre");
            if (inputPre && outputPre) {
                JsonValue sample(Json::objectValue);
                sample["input"] = textContent(inputPre->contents);
                sample["output"] = textContent(outputPre->contents);
                if (sample["output"].asString().empty()) sections["incomplete"] = true;
                else examples.append(std::move(sample));
            } else sections["incomplete"] = true;
            in = next;
            out = findBlock(samples, "div", "output", out->end);
        }
        if (in || out || examples.empty()) sections["incomplete"] = true;
    }
    return sections;
}

JsonValue parseLuoguStatement(std::string_view html, std::int64_t contest,
                              const std::string &index, const std::string &title) {
    // Only read the embedded JSON. Never execute scripts or forward page metadata.
    if (html.size() > 2 * 1024 * 1024) return {};
    const auto json = luoguContext(html);
    if (json.empty()) return {};
    JsonValue context;
    Json::CharReaderBuilder options;
    options["stackLimit"] = 64;
    options["rejectDupKeys"] = true;
    options["failIfExtra"] = true;
    const std::unique_ptr<Json::CharReader> reader(options.newCharReader());
    try {
        if (!reader->parse(json.data(), json.data() + json.size(), &context, nullptr)) return {};
    } catch (const Json::Exception &) { return {}; }
    if (!context.isObject() || !context["data"].isObject()) return {};
    const auto &p = context["data"]["problem"];
    const auto key = std::to_string(contest) + index;
    const auto url = "https://codeforces.com/problemset/problem/" + std::to_string(contest) + "/" + index;
    if (!p.isObject() || p["type"] != "CF" || p["pid"] != "CF" + key || p["name"] != title ||
        !p["vjudge"].isObject() || p["vjudge"]["id"] != key || p["vjudge"]["link"] != url ||
        !p["content"].isObject() || !p["samples"].isArray() || p["samples"].empty()) return {};
    const auto &content = p["content"];
    if (content["locale"] != "en" || content["name"] != title) return {};
    const auto valid = [](const JsonValue &v, bool allowEmpty = false) {
        if (!v.isString()) return false;
        const auto text = v.asString();
        return text.size() <= 48000 && text.find('\0') == std::string::npos &&
            (allowEmpty || text.find_first_not_of(whitespace) != std::string::npos);
    };
    const auto read = [&](const char *field) {
        std::string text;
        if (valid(content[field])) appendText(text, content[field].asString());
        return text;
    };
    JsonValue result(Json::objectValue);
    result["source"] = "luogu";
    result["url"] = url;
    result["description"] = read("description");
    result["input"] = read("formatI");
    result["output"] = read("formatO");
    for (const auto *field : {"description", "input", "output"})
        if (!valid(result[field])) return {};
    for (const auto *field : {"background", "hint"})
        if (!content[field].isNull() && !valid(content[field], true)) return {};
    if (const auto background = read("background"); !background.empty())
        result["description"] = background + "\n\n" + result["description"].asString();
    if (const auto note = read("hint"); !note.empty()) result["note"] = note;
    for (const auto *field : {"description", "input", "output", "note"}) {
        if (!result.isMember(field)) continue;
        const auto text = result[field].asString();
        if (text.find("![") != std::string::npos || text.find("<img") != std::string::npos ||
            text.find("<svg") != std::string::npos || text.find("\\includegraphics") != std::string::npos)
            return {};
    }
    for (const auto &sample : p["samples"]) {
        if (!sample.isArray() || sample.size() != 2 || !valid(sample[0], true) || !valid(sample[1])) return {};
        JsonValue example;
        example["input"] = sample[0];
        example["output"] = sample[1];
        result["examples"].append(std::move(example));
    }
    return result;
}
