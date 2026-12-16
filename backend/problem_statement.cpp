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
            return Tag{start, i + 1, html.substr(first, nameEnd - first),
                       html.substr(nameEnd, i - nameEnd), closing};
        }
    }
    return {};
}

bool hasClass(std::string_view attributes, std::string_view name) {
    for (auto pos = attributes.find("class"); pos != std::string_view::npos;
         pos = attributes.find("class", pos + 5)) {
        if (pos && whitespace.find(attributes[pos - 1]) == std::string_view::npos) continue;
        const auto equal = attributes.find_first_not_of(whitespace, pos + 5);
        if (equal == std::string_view::npos || attributes[equal] != '=') continue;
        const auto start = attributes.find_first_not_of(whitespace, equal + 1);
        if (start == std::string_view::npos || (attributes[start] != '"' && attributes[start] != '\'')) continue;
        const auto end = attributes.find(attributes[start], start + 1);
        if (end == std::string_view::npos) return false;
        const auto classes = attributes.substr(start + 1, end - start - 1);
        for (auto first = classes.find_first_not_of(whitespace); first != std::string_view::npos;) {
            const auto last = classes.find_first_of(whitespace, first);
            if (classes.substr(first, last - first) == name) return true;
            if (last == std::string_view::npos) break;
            first = classes.find_first_not_of(whitespace, last);
        }
    }
    return false;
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
        } else if (tag->name == "br" || (tag->closing &&
                   (tag->name == "p" || tag->name == "div" || tag->name == "li" || tag->name == "tr"))) {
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

JsonValue parseProblemStatement(std::string_view html) {
    const auto outer = findBlock(html, "div", "problem-statement");
    if (!outer) return {};
    const auto statement = outer->contents;
    const auto header = findBlock(statement, "div", "header");
    const auto input = findBlock(statement, "div", "input-specification");
    const auto output = findBlock(statement, "div", "output-specification");
    if (!header || !input || !output || header->end > input->start || input->end > output->start) return {};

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

    auto &examples = sections["examples"];
    examples = JsonValue(Json::arrayValue);
    const auto sampleTests = findBlock(statement, "div", "sample-tests");
    if (sampleTests) {
        const auto samples = sampleTests->contents;
        for (auto in = findBlock(samples, "div", "input"); in; ) {
            const auto out = findBlock(samples, "div", "output", in->end);
            if (!out) { sections["incomplete"] = true; break; }
            const auto inputPre = findBlock(in->contents, "pre");
            const auto outputPre = findBlock(out->contents, "pre");
            if (inputPre && outputPre) {
                JsonValue sample(Json::objectValue);
                sample["input"] = textContent(inputPre->contents);
                sample["output"] = textContent(outputPre->contents);
                examples.append(std::move(sample));
            } else sections["incomplete"] = true;
            in = findBlock(samples, "div", "input", out->end);
        }
        if (examples.empty()) sections["incomplete"] = true;
    }
    return sections;
}
