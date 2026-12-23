#pragma once

#include "review_protocol.h"

namespace review {

// Only the outbound copy contains full sources. Both directions use the same
// first-attempt and first-AC selection from the immutable worker snapshot.
bool prepareCitations(const Material &material, JsonValue &modelInput, JsonValue &schema, std::string &rules);

struct CitationSummary {
    bool targetReportOnly;
    bool hasSkillEvidence;
    std::string comparison;
};

CitationSummary resolveCitations(const Material &material, const JsonValue &response, JsonValue &result);

}  // namespace review
