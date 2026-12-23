#pragma once

#include "common.h"
#include <functional>
#include <vector>

namespace submissions {

struct Page {
    JsonValue metadata{Json::arrayValue};
    JsonValue sources{Json::arrayValue};
    Json::Int64 newest = 0;
    Json::Int64 oldest = 0;
};

// An empty owner always means public metadata only.
Page parsePage(const JsonValue &entries, const std::string &owner);

using ReadPage = std::function<JsonValue(int offset, int count)>;
using SavePage = std::function<void(const Page &, const JsonValue &checkpoint, bool finished)>;

// Distance is the one-based rank among locally known submissions older than
// the last contiguous page. Submission IDs themselves are not consecutive.
struct SourceGap {
    Json::Int64 id;
    Json::Int64 distance;
};
using FindSourceGaps = std::function<std::vector<SourceGap>(Json::Int64 below)>;

// Save must commit the page and its checkpoint together, or throw.
void ingest(JsonValue checkpoint, Json::Int64 oldestPending, const std::string &owner,
            const ReadPage &read, const SavePage &save, const FindSourceGaps &findGaps = {});

}  // namespace submissions
