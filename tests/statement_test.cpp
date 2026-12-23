#include "statement_sources.h"
#include "problem_statement.h"
#include <iostream>

namespace {
void testCfdb() {
    auto doc = decodeJson(R"({
      "schema":2,"contentKind":"statement","sourceKind":"html","contestId":"2114","index":"C",
      "problemCode":"2114C","sourceUrl":"https://codeforces.com/contest/2114/problem/C",
      "assets":[],"diagnostics":[],"unrelated":"private metadata",
      "document":{"kind":"document","children":[
        {"kind":"heading","attrs":{"role":"title"},"children":[{"kind":"text","text":"C. Need More Arrays"}]},
        {"kind":"section","attrs":{"role":"body"},"children":[
          {"kind":"paragraph","children":[{"kind":"text","text":"Compare $$$a_i$$$."}]},
          {"kind":"list","children":[{"kind":"list_item","children":[{"kind":"text","text":"Example."}]}]}]},
        {"kind":"section","attrs":{"role":"input_specification"},"children":[
          {"kind":"heading","children":[{"kind":"text","text":"Input"}]},
          {"kind":"text","text":"$$$t \\le 10^4$$$"}]},
        {"kind":"section","attrs":{"role":"output_specification"},"children":[
          {"kind":"heading","children":[{"kind":"text","text":"Output"}]},
          {"kind":"text","text":"Answer"}]},
        {"kind":"section","attrs":{"role":"samples"},"children":[
          {"kind":"heading","children":[{"kind":"text","text":"Example"}]},
          {"kind":"section","attrs":{"role":"sample"},"children":[
            {"kind":"section","attrs":{"role":"sample_input"},"children":[
              {"kind":"heading","children":[{"kind":"text","text":"Input"}]},
              {"kind":"code_block","text":"\n1\n\n2\n"}]},
            {"kind":"section","attrs":{"role":"sample_output"},"children":[
              {"kind":"heading","children":[{"kind":"text","text":"Output"}]},
              {"kind":"code_block","text":"\n3\n"}]}
          ]}]}
      ]}})");
    const auto parse = [](const std::string &text) {
        return parseCfdbStatement(text, 2114, "C", "Need More Arrays");
    };
    const auto good = encodeJson(doc);
    const auto result = parse(good);
    if (result["source"] != "cfdb" || result["description"] != "Compare $$$a_i$$$.\n- Example." ||
        result["input"] != "$$$t \\le 10^4$$$" || result["examples"][0]["input"] != "1\n\n2" ||
        result["examples"][0]["output"] != "3" || encodeJson(result).find("private") != std::string::npos)
        throw std::runtime_error("cfdb lost structure or included unrelated data");
    const auto reject = [&](JsonValue &field, const JsonValue &bad) {
        const auto saved = field;
        field = bad;
        if (!parse(encodeJson(doc)).isNull()) throw std::runtime_error("invalid cfdb document accepted");
        field = saved;
    };
    for (const auto *field : {"schema","contentKind","sourceKind","contestId","index","problemCode","sourceUrl"})
        reject(doc[field], "incorrect");
    reject(doc["assets"], decodeJson("[1]"));
    reject(doc["diagnostics"], decodeJson("[1]"));
    auto &sections = doc["document"]["children"];
    reject(sections[0]["children"][0]["text"], "C. Different title");
    reject(sections[1]["children"][0]["children"][0]["kind"], "math_inline");
    reject(sections[1]["children"][0]["kind"], "image");
    reject(sections[2]["attrs"]["role"], "body");
    reject(sections[3]["children"][1]["text"], "  ");
    reject(sections[4]["children"][1]["children"][1]["attrs"]["role"], "sample_input");
    reject(sections[4]["children"][1]["children"][1]["children"][1]["text"], "");
    if (!parse(good + "{}").isNull() || !parse("{\"schema\":2," + good.substr(1)).isNull() ||
        !parse("<title>Just a moment...</title>").isNull() || !parse("[]").isNull())
        throw std::runtime_error("invalid cfdb JSON accepted");
}
}  // namespace

int main(int argc, char **argv) {
    testCfdb();
    const auto check = [](bool ok, const char *message) {
        if (!ok) throw std::runtime_error(message);
    };
    const auto page = [](const std::string &body) {
        return R"(<script id="lentille-context" type="application/json">)" + body + "</script>";
    };
    const auto parse = [&](const std::string &body) {
        return parseLuoguStatement(page(body), 108, "B", "Datatypes");
    };
    auto data = decodeJson(R"({"data":{"problem":{"type":"CF","pid":"CF108B","name":"Datatypes",
        "vjudge":{"id":"108B","link":"https://codeforces.com/problemset/problem/108/B"},
        "content":{"locale":"en","name":"Datatypes","description":"a &lt; b","formatI":"10^{5}","formatO":"YES"},
        "samples":[["3\n64 16 32","NO"]]}},"user":{"token":"secret"}})");
    const auto result = parse(encodeJson(data));
    check(result["description"] == "a < b" && result["input"] == "10^{5}" &&
          result["examples"][0]["input"] == "3\n64 16 32", "lost formula or newline");
    check(encodeJson(result).find("secret") == std::string::npos, "forwarded unrelated data");
    const auto html = [&](const std::string &body) {
        return parseLuoguStatement(body, 108, "B", "Datatypes");
    };
    const auto json = encodeJson(data);
    int requests = 0;
    MirrorResponse response{page(json), 200};
    const StatementMirror luogu{"luogu", [&](const std::string &key) {
        ++requests;
        return key == "108B" ? response : MirrorResponse{};
    }, parseLuoguStatement};
    JsonValue backup;
    backup["source"] = "cfdb";
    const StatementMirror cfdb{"cfdb", [&](const std::string &) {
        ++requests;
        return MirrorResponse{};
    }, parseCfdbStatement};
    const auto choose = [&](const JsonValue &cached) {
        return selectStatementMirror({luogu, cfdb}, 108, "B", "Datatypes", cached);
    };
    check(choose(result).sections == result && requests == 0, "retried a verified mirror");
    check(choose(backup).sections == result && requests == 1, "failed to upgrade cached snapshot");
    check(selectStatementMirror({}, 108, "B", "Datatypes", result).sections.isNull(), "used disabled cache");
    const auto issue = [&](MirrorResponse value, const char *code) {
        response = std::move(value);
        const auto before = requests;
        const auto selected = choose(backup);
        check(selected.sections == backup && requests == before + 1, "lost or re-requested snapshot");
        check(selected.issues.size() == 1 && selected.issues["luogu"] == code, code);
        check(encodeJson(selected.issues).find("secret") == std::string::npos, "forwarded provider metadata");
    };
    issue({"secret", 429}, "limited");
    issue({"secret", 403}, "denied");
    issue({"secret", 404}, "missing");
    issue({"secret", 200}, "invalid");
    issue({}, "unavailable");
    issue({"", 0, true}, "cooling");
    const StatementMirror broken{"cfdb", [](const std::string &) -> MirrorResponse {
        throw std::runtime_error("secret");
    }, parseCfdbStatement};
    response = {page(json), 200};
    const auto recovered = selectStatementMirror({broken, luogu}, 108, "B", "Datatypes", {});
    check(recovered.sections == result && recovered.issues["cfdb"] == "unavailable", "mirror exception leaked");
    const auto reordered = "<script nonce='k>v' type = 'application/json'\n id='lentille-context'>" + json + "</script>";
    check(html("<!--" + page("bad") + "-->" + reordered) == result, "attribute order or quotes changed");
    check(html("<!--" + page(json) + "-->").isNull(), "accepted a commented-out context");
    check(html(page(json) + reordered).isNull(), "accepted ambiguous contexts");
    check(html("<script data-info=' id=\"lentille-context\"' type='application/json'>" + json + "</script>").isNull(),
          "accepted a lookalike attribute");
    check(html("<script id='lentille-context' type='text/javascript'>" + json + "</script>").isNull(),
          "accepted executable script");
    const std::string officialPage = R"(
        <div data-name=' class="problem-statement"'>wrong</div>
        <div class=problem-statement><div class=header><div class=title>B. A &amp; B</div></div>
        <p>a<sub>i</sub> &lt; 5</p><div class=input-specification>Input</div>
        <div class="other output-specification">Output</div></div>)";
    const auto official = parseProblemStatement(officialPage, "B. A & B");
    check(official["description"] == "a_{i} < 5" && official["output"] == "Output", "invalid class match");
    check(parseProblemStatement(officialPage, "A. A & B").isNull(), "accepted wrong index");
    check(parseProblemStatement(officialPage, "B. Other").isNull(), "accepted wrong title");
    check(parseProblemStatement(officialPage + officialPage, "B. A & B").isNull(), "accepted multiple statements");
    auto noTitle = officialPage;
    noTitle.replace(noTitle.find("class=title"), 11, "class=other");
    check(parseProblemStatement(noTitle, "B. A & B").isNull(), "accepted missing title");
    auto ambiguous = officialPage;
    ambiguous.insert(ambiguous.find("<div class=title>"), "<div class=title>B. A &amp; B</div>");
    check(parseProblemStatement(ambiguous, "B. A & B").isNull(), "accepted multiple titles");
    for (const auto *extra : {"<div class=header>Other</div>", "<div class=problem-statement>Other</div>"}) {
        auto nested = officialPage;
        nested.insert(nested.find("<p>"), extra);
        check(parseProblemStatement(nested, "B. A & B").isNull(), "accepted ambiguous statement structure");
    }
    check(parse("{").isNull() && parse("[]").isNull() && parse(R"({"data":1})").isNull(), "invalid JSON");
    auto &problem = data["data"]["problem"];
    for (const auto *key : {"name", "pid", "type", "vjudge", "samples", "content"}) {
        const auto saved = problem[key];
        problem[key] = "wrong";
        check(parse(encodeJson(data)).isNull(), key);
        problem[key] = saved;
    }
    problem["content"]["description"] = "![diagram](https://example.org/a.png)";
    check(parse(encodeJson(data)).isNull(), "lost diagram");
    if (argc == 2 && std::string(argv[1]) == "--live-cfdb") {
        const auto raw = fetchCfdbDocument("2114C").body;
        const auto live = parseCfdbStatement(raw, 2114, "C", "Need More Arrays");
        if (live["source"] != "cfdb" || live["input"].asString().find("10^4") == std::string::npos ||
            live["examples"].size() != 1 || live["examples"][0]["output"] != "3\n2\n2\n1\n3\n1") {
            std::cerr << "2114C unavailable or unexpected format (" << raw.size() << " bytes)\n";
            return 1;
        }
        std::cout << "2114C live: cfdb title, formula and sample verified.\n";
    }
    if (argc == 2 && std::string(argv[1]) == "--live") {
        const auto live = parseLuoguStatement(fetchLuoguPage("108B").body, 108, "B", "Datatypes");
        const auto input = live["input"].asString();
        if (input.find("10^{5}") == std::string::npos || input.find("10^{9}") == std::string::npos ||
            live["description"].asString().find("2^{a_{i}}") == std::string::npos ||
            live["examples"].size() != 2 || live["examples"][1]["output"].asString().find("YES") == std::string::npos) {
            std::cerr << "108B unavailable or unexpected format\n";
            return 1;
        }
        std::cout << "108B live: Datatypes, exponents and both examples verified.\n";
    }
}
