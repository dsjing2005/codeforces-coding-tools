#include "submission_import.h"
#include <algorithm>
#include <iostream>
#include <vector>

namespace {
void check(bool ok, const char *message) {
    if (!ok) throw std::runtime_error(message);
}

template <class Action>
void rejects(Action action) {
    try {
        action();
    } catch (const std::runtime_error &) {
        return;
    }
    throw std::runtime_error("invalid page accepted");
}

JsonValue entries(int head, int count) {
    JsonValue rows(Json::arrayValue);
    auto base = decodeJson(R"({
        "problem":{"contestId":100,"index":"A"},"verdict":"OK",
        "creationTimeSeconds":123456,"programmingLanguage":"C++",
        "author":{"members":[{"handle":"Student"}]}
    })");
    for (int i = 0; i < count; ++i) {
        base["id"] = head - i;
        rows.append(base);
    }
    return rows;
}

void sources() {
    auto rows = entries(10, 6);
    rows[0]["sourceCode"] = "code";
    rows[1]["source"] = "code";
    rows[2]["sourceBase64"] = "Y29kZQ==";
    rows[3]["sourceBase64"] = "Y29kZQ!!";
    rows[4]["sourceCode"] = "private";
    rows[4]["author"]["members"][0]["handle"] = "Other";
    rows[5]["sourceCode"] = std::string("a\0b", 3);
    check(submissions::parsePage(rows, "").sources.empty(), "public source cached");
    const auto page = submissions::parsePage(rows, "student");
    check(page.sources.size() == 3, "source ownership or encoding error");
    for (const auto &source : page.sources)
        check(source["code"] == "Y29kZQ==", "incorrect source bytes");
    const auto metadata = encodeJson(page.metadata);
    check(metadata.find("source") == std::string::npos && metadata.find("members") == std::string::npos,
          "metadata includes source or author");
    rows[5]["id"] = 10;
    rejects([&] { submissions::parsePage(rows, "student"); });
    rows[5].removeMember("id");
    rejects([&] { submissions::parsePage(rows, "student"); });
}

struct Import {
    JsonValue state{Json::objectValue};
    std::vector<int> requests;
    int commits = 0;
    bool finished = false;
    submissions::FindSourceGaps findGaps;

    void run(const submissions::ReadPage &read, int oldest = 0, const std::string &owner = "student") {
        submissions::ingest(state, oldest, owner, [&](int offset, int count) {
            requests.push_back(offset);
            return read(offset, count);
        }, [&](const submissions::Page &, const JsonValue &checkpoint, bool done) {
            state = checkpoint;
            finished = done;
            ++commits;
        }, findGaps);
    }
};

void history() {
    Import singlePage;
    singlePage.run([](int, int count) {
        check(count == 500, "wrong public page size");
        return entries(22, 2);
    }, 0, "");
    check(singlePage.finished && singlePage.commits == 1 && singlePage.state["watermark"] == 22, "single page fetched twice");
    Import empty;
    empty.run([](int, int) { return entries(0, 0); });
    check(empty.finished && empty.state["watermark"] == 0, "empty first import");

    Import resumed;
    rejects([&] {
        resumed.run([](int offset, int count) {
            if (offset > 1) throw std::runtime_error("connection interrupted");
            return entries(110, count);
        });
    });
    check(!resumed.finished && resumed.state["offset"] == 91 && resumed.state["initialHead"] == 110,
          "history progress lost");
    rejects([&] { resumed.run([](int, int) { return entries(0,0); }); });
    check(resumed.commits == 1 && resumed.state["offset"] == 91, "empty continuation finished an import");
    resumed.run([](int offset, int count) {
        return offset == 91 ? entries(20, 20) : entries(115, count);
    });
    check(resumed.requests == std::vector<int>({1,91,91,1,91,1}) && resumed.finished && resumed.state["watermark"] == 115,
          "history resume failed to capture new head");
}

void pageContinuity() {
    Import history;
    const auto gap = [](int offset, int count) {
        return offset == 1 ? entries(250, count) : entries(130, 20);
    };
    rejects([&] { history.run(gap); });
    check(history.commits == 1 && !history.finished && history.state["tail"] == 151,
          "history committed across a missing range");
    const auto interrupted = history.state;
    history.requests.clear();
    history.run([](int offset, int count) {
        return entries(221-offset, std::min(count,221-offset));
    });
    check(history.requests == std::vector<int>({91,1,91,181,1}) && history.finished &&
          history.state["watermark"] == 220 && !history.state.isMember("tail"),
          "resume skipped the range above a shifted offset");
    Import legacy;
    legacy.state = interrupted;
    legacy.state.removeMember("tail");
    legacy.run([](int offset, int count) { return entries(251-offset,std::min(count,251-offset)); });
    check(legacy.requests == std::vector<int>({1,91,181,1}) && legacy.finished,
          "legacy checkpoint did not re-establish an overlap");

    Import incremental;
    incremental.state = decodeJson(R"({"complete":true,"watermark":140})");
    rejects([&] { incremental.run(gap); });
    check(incremental.commits == 1 && !incremental.finished && incremental.state["watermark"] == 140,
          "incremental watermark advanced across a missing range");
}

void incremental() {
    Import sync;
    sync.state = decodeJson(R"({"complete":true,"watermark":299})");
    const auto old = sync.state;
    rejects([&] { sync.run([](int, int count) { return entries(300, count); }, 100); });
    check(sync.commits == 1 && !sync.finished && sync.state == old, "repeated page advanced watermark");
    rejects([&] { sync.run([](int, int) { return entries(0, 0); }); });
    check(sync.state == old, "empty response cleared watermark");
    rejects([&] {
        sync.run([](int offset, int count) { return entries(300, offset == 1 ? count : 0); }, 100);
    });
    check(sync.state == old && !sync.finished, "empty middle page moved the watermark");
    sync.requests.clear();
    sync.run([](int offset, int count) { return entries(301-offset, count); }, 100);
    check(sync.requests == std::vector<int>({1,91,181}) && sync.finished && sync.state["watermark"] == 300,
          "old pending submission skipped");
}

void sparseRepair() {
    using Gaps = std::vector<submissions::SourceGap>;
    const auto old = decodeJson(R"({"complete":true,"watermark":998})");
    Import sync;
    sync.state = old;
    sync.findGaps = [](Json::Int64 below) {
        check(below == 811, "repair skipped an old pending verdict");
        return Gaps{{500,311},{499,312},{100,711}};
    };
    auto read = [](int offset, int count) {
        auto rows = entries(1001-offset, count);
        for (auto &entry : rows) {
            if (entry["id"] == 500 || entry["id"] == 100) entry["sourceCode"] = "verified";
            if (entry["id"] == 499) {
                entry["sourceCode"] = "not ours";
                entry["author"]["members"][0]["handle"] = "other";
            }
        }
        return rows;
    };
    rejects([&] {
        sync.run([&](int offset, int count) {
            if (offset == 891) throw std::runtime_error("interrupted");
            return read(offset, count);
        }, 870);
    });
    check(sync.requests == std::vector<int>({1,91,491,891}) && !sync.finished && sync.state["watermark"] == 998,
          "interruption moved the watermark or used a linear scan");
    check(sync.state["repair"]["checked"].asInt() == 2 && sync.state["repair"]["recovered"].asInt() == 1,
          "unverified source counted as recovered");
    sync.requests.clear();
    sync.findGaps = [](Json::Int64) { return Gaps{{100,801}}; };
    sync.run(read);
    check(sync.requests == std::vector<int>({1,891}) && sync.finished && sync.state["watermark"] == 1000 &&
          sync.state["repair"]["total"].asInt() == 1 && sync.state["repair"]["recovered"].asInt() == 1,
          "retry ignored committed source recovery");

    // A removed or hidden range can make the predicted offset too large.
    for (const bool empty : {false,true}) {
        Import drift;
        drift.state = old;
        drift.findGaps = [](Json::Int64) { return Gaps{{800,401}}; };
        drift.run([&](int offset, int count) {
            if (empty && offset == 491) return entries(0,0);
            auto rows = read(offset, count);
            if (offset == 181) rows[20]["sourceCode"] = "found";
            return rows;
        });
        check(drift.requests == std::vector<int>({1,491,91,181}) && drift.commits == 3 &&
              drift.state["repair"]["recovered"].asInt() == 1, "offset drift lost a missing source");
    }
    Import history;
    history.findGaps = [](Json::Int64) -> Gaps { throw std::runtime_error("unexpected history rescan"); };
    history.run([](int offset, int count) { return entries(101-offset, offset == 1 ? count : 10); });
    check(history.finished && history.requests == std::vector<int>({1,91,1}), "exact page boundary not accepted");
    history.state = old;
    history.run(read, 0, "");
    check(!history.state.isMember("repair"), "public sync requested a source repair");
}
}  // namespace

int main() {
    try {
        sources();
        history();
        pageContinuity();
        incremental();
        sparseRepair();
        return 0;
    } catch (const std::exception &error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
