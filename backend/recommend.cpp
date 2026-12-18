#include "recommend.h"

#include <algorithm>
#include <cstdlib>
#include <functional>
#include <tuple>
#include <utility>

namespace practice {

namespace {

auto score(const Candidate &candidate, int target, const std::set<std::string> &uncovered,
           bool duplicateTopic = false) {
    const int distance = std::abs(candidate.rating - target);
    const bool hasGain = uncovered.count(candidate.coverageTopic) != 0;
    return std::make_tuple(distance > preferredRatingWindow ? distance : 0, candidate.repeated,
                           !hasGain, std::max(0, distance - 100), duplicateTopic, distance, candidate.tried,
                           candidate.lastRecommended, candidate.contest, std::cref(candidate.index));
}

}  // namespace

PracticePlan planPractice(int base, const std::vector<Performance> &recent) {
    PracticePlan plan{base, base};
    for (const auto &problem : recent) {
        ++plan.sample;
        plan.easy += problem.outcome == Outcome::easy;
        plan.blocked += problem.outcome == Outcome::blocked;
        if (problem.topic.empty()) continue;
        auto entry = std::find_if(plan.priorities.begin(), plan.priorities.end(),
            [&](const TopicResults &result) { return result.topic == problem.topic; });
        if (entry == plan.priorities.end()) {
            plan.priorities.push_back({problem.topic});
            entry = plan.priorities.end() - 1;
        }
        ++entry->sample;
        entry->blocked += problem.outcome == Outcome::blocked;
    }
    auto &topics = plan.priorities;
    if (plan.sample < 5) {
        topics.clear();
        return plan;
    }
    if (plan.easy * 10 >= plan.sample * 7) plan.target += 100;
    else if (plan.blocked * 2 >= plan.sample) plan.target = std::max(800, base - 100);
    topics.erase(std::remove_if(topics.begin(), topics.end(), [](const TopicResults &t) {
        return t.blocked < 2 || t.blocked * 2 < t.sample;
    }), topics.end());
    // Prefer more independent examples, then a higher blocked rate, then recency.
    std::stable_sort(topics.begin(), topics.end(), [](const TopicResults &a, const TopicResults &b) {
        return a.blocked != b.blocked ? a.blocked > b.blocked : a.sample < b.sample;
    });
    return plan;
}

std::optional<FocusMatch> findFocusMatch(const std::vector<Candidate> &candidates, int target,
                                        const std::set<std::string> &uncovered, const std::vector<FocusNote> &notes) {
    for (const bool matchSkill : {true, false}) {
        for (const int window : {preferredRatingWindow, maxRatingWindow}) {
            for (std::size_t index = 0; index < notes.size(); ++index) {
                const auto &note = notes[index];
                if (matchSkill ? note.skill.empty() : note.exactMatchOnly) continue;
                auto best = candidates.size();
                for (std::size_t i = 0; i < candidates.size(); ++i) {
                    const auto &candidate = candidates[i];
                    const bool matches = matchSkill ? candidate.skills.count(note.skill) != 0
                                                   : candidate.tags.count(note.topic) != 0;
                    if (matches && candidate.id != note.problem && !candidate.repeated &&
                        note.previousVariants.count(candidate.id) == 0 &&
                        std::abs(candidate.rating - target) <= window &&
                        (best == candidates.size() ||
                         score(candidate, target, uncovered) < score(candidates[best], target, uncovered))) {
                        best = i;
                    }
                }
                if (best != candidates.size()) return FocusMatch{best, index, matchSkill};
            }
        }
    }
    return std::nullopt;
}

Selection chooseFour(std::vector<Candidate> candidates, const PracticePlan &plan,
                     std::set<std::string> uncovered, const std::vector<FocusNote> &focusNotes) {
    Selection selection;
    const int target = plan.target;
    std::set<std::string> selectedTopics;
    candidates.erase(std::remove_if(candidates.begin(), candidates.end(), [&](const Candidate &candidate) {
        return std::abs(candidate.rating - target) > maxRatingWindow;
    }), candidates.end());
    const auto pick = [&](std::vector<Candidate>::iterator candidate) {
        uncovered.erase(candidate->coverageTopic);
        selectedTopics.insert(candidate->coverageTopic);
        selection.problems.push_back(std::move(*candidate));
        if (candidate != candidates.end() - 1) *candidate = std::move(candidates.back());
        candidates.pop_back();
    };
    if (const auto match = findFocusMatch(candidates, target, uncovered, focusNotes)) {
        selection.focus = focusNotes[match->note];
        selection.matchedSkill = match->matchedSkill;
        pick(candidates.begin() + match->candidate);
    } else {
        for (const auto &priority : plan.priorities) {
            auto best = candidates.end();
            for (auto it = candidates.begin(); it != candidates.end(); ++it) {
                if (it->coverageTopic != priority.topic || it->tried || it->repeated ||
                    std::abs(it->rating - target) > 100) continue;
                if (best == candidates.end() || score(*it, target, uncovered) < score(*best, target, uncovered))
                    best = it;
            }
            if (best == candidates.end()) continue;
            selection.reinforcement = priority;
            pick(best);
            break;
        }
    }
    while (!candidates.empty() && selection.problems.size() < 4) {
        pick(std::min_element(candidates.begin(), candidates.end(),
            [&](const Candidate &left, const Candidate &right) {
                return score(left, target, uncovered, selectedTopics.count(left.coverageTopic) != 0) <
                       score(right, target, uncovered, selectedTopics.count(right.coverageTopic) != 0);
            }));
    }
    return selection;
}

}  // namespace practice
