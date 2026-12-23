#pragma once

#include "common.h"
#include "recommend.h"

// Database reads shared by session creation, review previews and the cloud shortlist.
namespace planning {

struct Inputs {
    practice::PracticePlan plan;
    practice::Coverage coverage;
    practice::FocusQueue queue;
    std::vector<practice::Candidate> candidates;
};

std::string currentPeriod(Database &db);
Inputs load(Database &db, const std::string &period);
JsonValue reviewOptions(Database &db, std::int64_t problem, std::int64_t session, int position,
                        const JsonValue &skills, const JsonValue &topics);

}  // namespace planning
