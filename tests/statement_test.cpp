#include "luogu.h"
#include "problem_statement.h"
#include <iostream>

int main(int argc, char **argv) {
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
    const auto reordered = "<script nonce='k>v' type = 'application/json'\n id='lentille-context'>" + json + "</script>";
    check(html("<!--" + page("bad") + "-->" + reordered) == result, "attribute order or quotes changed");
    check(html("<!--" + page(json) + "-->").isNull(), "accepted a commented-out context");
    check(html(page(json) + reordered).isNull(), "accepted ambiguous contexts");
    check(html("<script data-info=' id=\"lentille-context\"' type='application/json'>" + json + "</script>").isNull(),
          "accepted a lookalike attribute");
    check(html("<script id='lentille-context' type='text/javascript'>" + json + "</script>").isNull(),
          "accepted executable script");
    const auto official = parseProblemStatement(R"(
        <div data-name=' class="problem-statement"'>wrong</div>
        <div class=problem-statement><div class=header>Title</div>
        <p>a<sub>i</sub> &lt; 5</p><div class=input-specification>Input</div>
        <div class="other output-specification">Output</div></div>)");
    check(official["description"] == "a_{i} < 5" && official["output"] == "Output", "invalid class match");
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
    if (argc == 2 && std::string(argv[1]) == "--live") {
        const auto live = parseLuoguStatement(fetchLuoguPage("108B"), 108, "B", "Datatypes");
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
