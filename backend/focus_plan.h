#pragma once

#include "recommend.h"

namespace practice {

struct FocusMatch {
    std::size_t candidate;
    std::size_t note;
    bool matchedSkill;
};

struct Reinforcement {
    std::size_t candidate;
    TopicResults priority;
};

// Candidate indices refer to the unchanged input pool. Only the first match
// is assigned this round. Later matches are tentative and use distinct IDs.
struct FocusPlan {
    std::optional<FocusMatch> next;
    std::vector<std::optional<FocusMatch>> matches;
    std::set<std::size_t> contended;
    std::set<std::int64_t> held;
    std::optional<Reinforcement> reinforcement;
};

FocusPlan planFocus(const std::vector<Candidate> &candidates, const PracticePlan &plan,
                    const Coverage &coverage, const FocusQueue &queue);

}  // namespace practice
