#pragma once

#include <cstddef>
#include <cstdint>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace practice {

constexpr int preferredRatingWindow = 400;
constexpr int maxRatingWindow = 600;
constexpr int standardWindow = 100;
constexpr int coverageWindow = 200;

enum class Outcome { neutral, easy, blocked };

struct Performance {
    std::string topic;
    Outcome outcome;
    std::string skill;
};

struct TopicResults {
    std::string topic;
    std::string skill;
    int sample = 0;
    int blocked = 0;
};

struct Coverage {
    std::set<std::string> uncovered;
    std::map<std::string, int> counts;
    std::set<std::string> skills;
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
    int rotation;
    bool needsInteraction() const { return tags.count("interactive") || tags.count("communication"); }
};

struct Feedback {
    std::int64_t session;
    int position;
    std::int64_t contest;
    std::string index;
    int rating;
    int attempts;
    std::string outcome;
    int pending = 0;

    bool needsSupport() const { return outcome == "blocked" || outcome == "skipped"; }
    int aim(int target) const;
};

struct Suggestion {
    std::int64_t problem;
    std::string reason;
    std::string task;
};

struct FocusNote {
    std::int64_t session;
    int position;
    std::int64_t problem;
    std::string topic;
    std::int64_t diagnosisRun;
    std::string skill;
    bool exactMatchOnly = false;
    std::optional<Feedback> feedback{};
    std::vector<Suggestion> suggestions;
    bool isRetry() const { return diagnosisRun == 0 && feedback.has_value(); }
    const Suggestion *suggestionFor(const Candidate &c) const;
};

struct FocusQueue {
    std::vector<FocusNote> notes;
    std::set<std::string> reservedSkills;
    std::set<std::int64_t> reservedProblems;
    bool reserved(const Candidate &candidate) const;
};

struct Selection {
    std::vector<Candidate> problems;
    FocusNote focus{};
    bool matchedSkill = false;
    TopicResults reinforcement;
};

PracticePlan planPractice(int base, const std::vector<Performance> &recent);
Selection chooseFour(std::vector<Candidate> candidates, const PracticePlan &plan,
                     const Coverage &coverage, const FocusQueue &queue);

}  // namespace practice
