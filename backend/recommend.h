#pragma once

#include <cstdint>
#include <set>
#include <string>
#include <vector>

namespace practice {

enum class Outcome { neutral, easy, blocked };

struct Performance {
    int rating;
    Outcome outcome;
};

struct Candidate {
    std::int64_t id;
    std::int64_t contest;
    std::string index;
    int rating;
    std::set<std::string> tags;
    bool tried;
    bool repeated;
    std::int64_t lastRecommended;
};

struct FocusNote {
    std::int64_t session;
    int position;
    std::int64_t problem;
    std::string topic;
};

struct Selection {
    std::vector<Candidate> problems;
    FocusNote focus{};
};

int targetRating(int rating, const std::vector<Performance> &recent);
Selection chooseFour(std::vector<Candidate> candidates, int target,
                     std::set<std::string> uncovered, const std::vector<FocusNote> &focusNotes);

}  // namespace practice
