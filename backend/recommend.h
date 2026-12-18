#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace practice {

constexpr int preferredRatingWindow = 400;
constexpr int maxRatingWindow = 600;

enum class Outcome { neutral, easy, blocked };

struct Performance {
    std::string topic;
    Outcome outcome;
};

struct TopicResults {
    std::string topic;
    int sample = 0;
    int blocked = 0;
};

struct PracticePlan {
    int base;
    int target;
    int sample = 0;
    int easy = 0;
    int blocked = 0;
    std::vector<TopicResults> priorities;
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
    std::set<std::string> skills;
    std::string coverageTopic;
    std::string title;
};

struct FocusNote {
    std::int64_t session;
    int position;
    std::int64_t problem;
    std::string topic;
    std::int64_t diagnosisRun;
    std::string skill;
    bool exactMatchOnly = false;
    std::set<std::int64_t> previousVariants{};
};

struct Selection {
    std::vector<Candidate> problems;
    FocusNote focus{};
    bool matchedSkill = false;
    TopicResults reinforcement;
};

struct FocusMatch {
    std::size_t candidate;
    std::size_t note;
    bool matchedSkill;
};

PracticePlan planPractice(int base, const std::vector<Performance> &recent);
std::optional<FocusMatch> findFocusMatch(const std::vector<Candidate> &candidates, int target,
                                        const std::set<std::string> &uncovered, const std::vector<FocusNote> &notes);
Selection chooseFour(std::vector<Candidate> candidates, const PracticePlan &plan,
                     std::set<std::string> uncovered, const std::vector<FocusNote> &focusNotes);

}  // namespace practice
