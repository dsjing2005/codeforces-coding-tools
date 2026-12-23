#include "review_protocol.h"
#include "review_statement.h"
#include "assist_protocol.h"
#include <iostream>

namespace {
void check(bool ok, const char *message) {
    if (!ok) throw std::runtime_error(message);
}

template <typename F>
void rejected(F action, int status = 502) {
    try {
        action();
    } catch (const ApiError &error) {
        check(error.status == status, "wrong rejection status");
        return;
    }
    throw std::runtime_error("invalid model result accepted");
}

void checkStatementExcerpt() {
    check(review::statementExcerpt({}, true).isNull(), "missing statement became present");
    auto statement = decodeJson(R"({"description":"compare","input":"a b","output":"max",
        "examples":[{"input":"1 2","output":"2"}],"source":"cfdb","extra":"private"})");
    statement["input"] = std::string(12500, 'n') + " END OF CONSTRAINTS";
    statement["examples"][0]["output"] = std::string(1600, 'x');
    const auto full = review::statementExcerpt(statement,true);
    check(full["input"] == statement["input"] && full["examples"] == statement["examples"] &&
          full["truncated"] == false && full["source"] == "cfdb" && !full.isMember("extra"),
          "spare statement bytes were not shared");
    for (const bool cloud : {false, true}) {
        const std::size_t budget = cloud ? 78000 : 3970;
        auto page = statement;
        page["input"] = "n";
        page["examples"][0]["input"] = std::string(budget, 'a');
        page["examples"][1]["input"] = "3\n\n4";
        page["examples"][1]["output"] = "4";
        auto selected = review::statementExcerpt(page, cloud);
        check(selected["truncated"] == true && selected["omittedExamples"] == 1u &&
              selected["examples"].size() == 1 && selected["examples"][0]["sampleNumber"] == 2u &&
              selected["examples"][0]["input"] == "3\n\n4" && selected["examples"][0]["output"] == "4",
              "partial or renumbered sample");
        page["examples"].clear();
        std::string longText;
        while (longText.size() < budget) longText += "界";
        page["description"] = longText + "终点";
        const auto clipped = review::statementExcerpt(page, cloud);
        const auto excerpt = clipped["description"].asString();
        const auto cut = excerpt.find("\n[…中间内容已省略…]\n");
        check(clipped["truncatedFields"] == decodeJson(R"(["description"])") &&
              clipped["truncated"] == true && !clipped.isMember("omittedExamples") &&
              cut != std::string::npos && cut % 3 == 0 && excerpt.size() + 4 <= budget &&
              excerpt.substr(excerpt.size() - std::string("终点").size()) == "终点" &&
              excerpt.find("\n界") != std::string::npos, "invalid UTF-8 or lost constraints");
        page["description"] = "compare";
        for (int i=0; i<11; ++i) page["examples"].append(decodeJson(R"({"input":"1","output":"1"})"));
        const auto many = review::statementExcerpt(page, cloud);
        check(many["examples"].size() == (cloud ? 10u : 2u) &&
              many["omittedExamples"] == (cloud ? 1u : 9u), "sample count cap");
    }
}

void checkAssist() {
    auto statement = decodeJson(R"({"description":"compare","input":"a b","output":"max",
        "examples":[{"input":"1 2","output":"2"}],"source":"manual","ignored":"not for model"})");
    for (int level : {1,2,3}) {
        const auto hint = assist::makePrompt(statement, level, "compare endpoints");
        check(decodeJson(hint.material)["progress"]=="compare endpoints" &&
              hint.material.find("not for model")==std::string::npos, "hint included unrelated fields");
        auto valid = decodeJson(R"({"missing":"","hint":"Check equality","question":"What if a equals b?"})");
        assist::validate(valid, hint.schema, level);
        auto invalid = valid;
        invalid["hint"] = "int main() {}";
        rejected([&] { assist::validate(invalid, hint.schema, level); });
        valid["unverified"] = "text";
        rejected([&] { assist::validate(valid, hint.schema, level); });
    }
    const auto solution = assist::makePrompt(statement, 0, "private notes");
    check(solution.material.find("private notes") == std::string::npos, "solution leaked progress");
    auto out = decodeJson(R"({"missing":"","observation":"example","algorithm":"compare","proof":"cases",
        "time":"constant","space":"constant","boundaries":"equal","code":"#include <iostream>\nint main() {}"})");
    assist::validate(out, solution.schema, 0);
    out["code"] = "#include <iostream>\nint main() {";
    rejected([&] { assist::validate(out, solution.schema, 0); });
    rejected([&] { assist::makePrompt(statement, 4, ""); }, 400);
    for (const auto *flag : {"missingImage", "interactive", "incomplete", "truncated"}) {
        auto incomplete = statement;
        incomplete[flag] = true;
        rejected([&] { assist::makePrompt(incomplete, 1, ""); }, 422);
    }
}

void checkEnvelope() {
    auto reply = std::make_shared<JsonValue>();
    auto &choice = (*reply)["choices"][0];
    choice["finish_reason"] = "stop";
    (*reply)["usage"]["prompt_tokens"] = 123;
    auto &text = choice["message"]["content"];
    text = R"({"status":"diagnosis"})";
    JsonValue metrics;
    check(parseCompletion(reply, &metrics)["status"] == "diagnosis", "valid reply lost");
    check(metrics["prompt_tokens"] == 123 && metrics["finish"] == "stop", "usage lost");
    choice["finish_reason"] = "length";
    rejected([&] { parseCompletion(reply); }, 422);
    choice["finish_reason"] = "stop";
    for (const auto *bad : {"", "[]", "{} {}", R"({"status":"question","status":"diagnosis"})", "{} garbage"}) {
        text = bad;
        rejected([&] { parseCompletion(reply); });
    }
}

void checkEvidence() {
    review::Material material{decodeJson(R"({
        "truth":{"topicOptions":["math"],"skillOptions":[]},
        "userReport":{"answers":[]},"statementInfo":{"code":"challenge"}
    })"), {}, true};
    auto &input = material.input;
    auto &submissions = input["truth"]["submissions"];
    submissions = submissionEvidence({}, true);
    const auto empty = review::makePrompt(material);
    check(empty.schema["properties"]["status"]["enum"] == decodeJson(R"(["question","insufficient"])"),
          "diagnosis allowed without evidence");
    material.versions = {
        {"1", 1, "WRONG_ANSWER", "C++", "int n;\nreturn 0;"},
        {"2", 2, "OK", "C++", "int n;\nreturn 1;"},
        {"3", 3, "OK", "C++", "POST_AC_SOURCE"}
    };
    submissions = submissionEvidence(material.versions, true);
    const auto prompt = review::makePrompt(material);
    const auto sent = decodeJson(prompt.material);
    check(!sent.isMember("statementInfo") && prompt.material.find("POST_AC_SOURCE") == std::string::npos,
          "sent unrelated metadata or later submission");
    check(sent["truth"]["submissions"]["firstAcceptedSource"]["submissionId"] == "2", "wrong AC");
    check(!submissions.isMember("firstSubmissionSource"), "prompt modified stored material");
    auto response = decodeJson(R"({"status":"diagnosis","issueKey":"none","topic":"",
        "evidenceRefs":["S1","S1","C1","AC2"]})");
    const auto result = review::validate(response, material);
    check(result["evidence"].size() == 3, "citation deduplication");
    check(result["evidence"][1]["quote"] == "int n;" && result["evidence"][1]["submissionId"] == "1",
          "unchanged first attempt missing");
    response["evidenceRefs"].append("C999");
    rejected([&] { review::validate(response, material); });

    input["userReport"]["answers"] = decodeJson(R"([{"ref":"A1","answer":"first"},{"ref":"A2","answer":"last"}])");
    const auto finalPrompt = review::makePrompt(material);
    check(finalPrompt.schema["properties"]["status"]["enum"] == decodeJson(R"(["diagnosis","insufficient"])"),
          "third question allowed");
    check(finalPrompt.jsonInstructions().find(R"("status":"question")") == std::string::npos, "contradictory example");
    response["evidenceRefs"] = decodeJson(R"(["A1"])");
    rejected([&] { review::validate(response, material); });
    response["evidenceRefs"] = decodeJson(R"(["A2"])");
    check(review::validate(response, material)["evidence"][0]["quote"] == "last", "latest answer not used");
    response["status"] = "question";
    check(review::validate(response, material)["status"] == "insufficient", "third question persisted");
}
void checkDiffLines() {
    const auto diff = [](const std::string &left, const std::string &right) {
        const auto submissions = submissionEvidence({
            {"10", 1, "WRONG_ANSWER", "C++", left}, {"11", 2, "OK", "C++", right}
        }, true);
        return submissions["adjacentDiffs"][0];
    };
    const auto edit = diff("x++;\r\n\r\nsame\r\nx++;\r\nlast", "x++;\n\nsame\n++x;\nlast");
    const auto &refs = edit["citations"];
    check(refs.size()==2 && refs[0]["line"].asInt()==4 && refs[0]["side"]=="-" &&
          refs[1]["line"].asInt()==4 && refs[1]["side"]=="+", "diff used the first occurrence of a repeated line");
    const auto insertion = diff("a\nb\n", "a\n\nextra\nb\n");
    check(insertion["citations"].size()==1 && insertion["citations"][0]["line"].asInt()==3 &&
          insertion["citations"][0]["quote"]=="extra", "blank insertion shifted line numbers");
    std::string before = "head\n", after = "head\n";
    for (int i=0; i<260; ++i) {
        before += "left\n";
        after += "right\n";
    }
    const auto rewrite = diff(before, after);
    check(rewrite["truncated"]==true && rewrite["citations"].size()==10 &&
          rewrite["citations"][5]["submissionId"]=="11" && rewrite["citations"][5]["line"].asInt()==2,
          "large rewrite lost line numbers or per-side bounds");
}

void checkLineQuotes() {
    review::Material material{decodeJson(R"({
        "truth":{"topicOptions":["dp"],"skillOptions":[{"key":"base","label":"base","topic":"dp"}]},
        "userReport":{"answers":[]}
    })"), {}, true};
    std::string head, tail;
    for (int i=0; i<23; ++i) head += "// same\r\n";
    for (int i=0; i<13; ++i) tail += "// end\n";
    material.versions = {
        {"10",1,"WRONG_ANSWER","C++",head + "   dp[0] = 0;\r\n" + tail},
        {"11",2,"WRONG_ANSWER","C++",head + "middle\n" + tail},
        {"12",3,"OK","C++",head + "dp[0] = 1;\n" + tail},
        {"13",4,"OK","C++",head + "later\n" + tail}
    };
    auto &submissions = material.input["truth"]["submissions"];
    submissions = submissionEvidence(material.versions, true);
    auto prompt = review::makePrompt(material);
    check(prompt.schema["properties"]["lineQuotes"]["properties"]["L1"]["properties"]["submissionId"]["enum"]
              == decodeJson(R"(["10","12"])"), "line quotes offered for wrong versions");
    auto result = decodeJson(R"({
        "status":"diagnosis","topic":"dp","issueKey":"initialization","practice":"check base",
        "skillKey":"base","skillReason":"wrong initial condition","skillEvidenceRefs":["L2"],
        "evidenceRefs":["L1","L2","L2"],"lineQuotes":{
            "L1":{"submissionId":"10","quote":"  dp[0] = 0;","line":999},
            "L2":{"submissionId":"12","quote":"dp[0] = 1;"}
        }
    })");
    const auto verified = review::validate(result, material);
    auto corrected = material;
    corrected.input["userReport"]["answers"] = decodeJson(R"([{"ref":"A1","answer":"first"},{"ref":"A2","answer":"last"}])");
    auto mixed = result;
    mixed["evidenceRefs"].append("A1");
    mixed["evidenceRefs"].append("A2");
    mixed["skillEvidenceRefs"] = decodeJson(R"(["A1"])");
    rejected([&] { review::validate(mixed, corrected); });
    mixed["skillEvidenceRefs"] = decodeJson(R"(["A2"])");
    check(review::validate(mixed, corrected)["skillKey"] == "base", "latest skill report rejected");
    corrected.input["reportHints"]["excluded"].append("base");
    check(review::validate(mixed, corrected)["status"] == "insufficient",
          "general source citation overrode a correction to a report-only skill");
    mixed["skillEvidenceRefs"] = decodeJson(R"(["L2"])");
    check(review::validate(mixed, corrected)["skillKey"] == "base", "verified skill source ignored");
    const auto &evidence = verified["evidence"];
    check(evidence.size()==2 && evidence[0]["quote"]=="dp[0] = 0;" && evidence[0]["line"].asInt()==24 &&
          evidence[1]["line"].asInt()==24 && evidence[1]["submissionId"]=="12" &&
          !verified.isMember("lineQuotes") && verified["skillKey"]=="base", "line quote not resolved from source");
    auto bad = result;
    for (const auto *quote : {"// same", "invented", "   ", "dp[0] = 0;\r\n// end"}) {
        bad["lineQuotes"]["L1"]["quote"] = quote;
        rejected([&] { review::validate(bad, material); });
    }
    for (const auto *id : {"11","13"}) {
        bad["lineQuotes"]["L1"]["submissionId"] = id;
        bad["lineQuotes"]["L1"]["quote"] = std::string(id) == "11" ? "middle" : "later";
        rejected([&] { review::validate(bad, material); });
    }
    bad.removeMember("lineQuotes");
    rejected([&] { review::validate(bad, material); });
    material.cloud = false;
    check(!review::makePrompt(material).schema["properties"].isMember("lineQuotes"), "local schema changed");
    rejected([&] { review::validate(result, material); });
    material.cloud = true;
    material.versions = {material.versions[2]};
    submissions = submissionEvidence(material.versions, true);
    prompt = review::makePrompt(material);
    check(prompt.schema["properties"]["lineQuotes"]["properties"]["L1"]["properties"]["submissionId"]["enum"]
              == decodeJson(R"(["12"])"), "first AC appeared twice");
    result["evidenceRefs"] = decodeJson(R"(["L2"])");
    check(review::validate(result, material)["evidence"].size()==1, "single accepted source not quotable");
    material.versions.front().source = "dp[0] = 1;";
    submissions = submissionEvidence(material.versions, true);
    check(!review::makePrompt(material).schema["properties"].isMember("lineQuotes"), "short source schema bloated");
    rejected([&] { review::validate(result, material); });
}
}  // namespace

int main() {
    try {
        checkEnvelope();
        checkStatementExcerpt();
        checkAssist();
        checkEvidence();
        checkDiffLines();
        checkLineQuotes();
        return 0;
    } catch (const std::exception &error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
