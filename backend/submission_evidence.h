#pragma once

#include "common.h"
#include <cstdint>
#include <vector>

struct SubmissionVersion {
    std::string id;
    std::int64_t time;
    std::string verdict;
    std::string language;
    std::string source;
};

std::string utf8Prefix(const std::string &text, std::size_t bytes);
JsonValue submissionEvidence(const std::vector<SubmissionVersion> &versions, bool cloud);
