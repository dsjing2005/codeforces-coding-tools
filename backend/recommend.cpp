#include "recommend.h"

#include <algorithm>
#include <cstdlib>
#include <tuple>
#include <utility>

namespace practice {

namespace {

auto score(const Candidate &candidate, int target, const std::set<std::string> &uncovered) {
    const int distance = std::abs(candidate.rating - target);
    const bool hasGain = uncovered.count(candidate.coverageTopic) != 0;
    return std::make_tuple(distance > preferredRatingWindow ? distance : 0, candidate.repeated,
                           !hasGain, distance, candidate.tried,
                           candidate.lastRecommended, candidate.contest, candidate.index);
}

}  // namespace

int targetRating(int rating, const std::vector<Performance> &recent) {
    const int base = std::max(800, ((rating + 50) / 100) * 100);
    int sample = 0;
    int easy = 0;
    int blocked = 0;
    for (const auto &problem : recent) {
        if (std::abs(problem.rating - base) <= 200) {
            ++sample;
            easy += problem.outcome == Outcome::easy;
            blocked += problem.outcome == Outcome::blocked;
        }
    }
    if (sample >= 5 && easy * 10 >= sample * 7) {
        return base + 100;
    }
    if (sample >= 5 && blocked * 2 >= sample) {
        return std::max(800, base - 100);
    }
    return base;
}

std::optional<FocusMatch> findFocusMatch(const std::vector<Candidate> &candidates, int target,
                                        const std::set<std::string> &uncovered, const std::vector<FocusNote> &notes) {
    for (const auto &[lowerPriority,matchSkill] : {std::pair{false,true}, std::pair{false,false},
                                                    std::pair{true,true}, std::pair{true,false}}) {
        for (const int window : {preferredRatingWindow, maxRatingWindow}) {
            for (std::size_t index = 0; index < notes.size(); ++index) {
                const auto &note = notes[index];
                if (note.lowerPriority != lowerPriority || (matchSkill ? note.skill.empty() : note.exactMatchOnly)) continue;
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

Selection chooseFour(std::vector<Candidate> candidates, int target,
                     std::set<std::string> uncovered, const std::vector<FocusNote> &focusNotes) {
    Selection selection;
    candidates.erase(std::remove_if(candidates.begin(), candidates.end(), [&](const Candidate &candidate) {
        return std::abs(candidate.rating - target) > maxRatingWindow;
    }), candidates.end());
    const auto pick = [&](std::vector<Candidate>::iterator candidate) {
        uncovered.erase(candidate->coverageTopic);
        selection.problems.push_back(std::move(*candidate));
        candidates.erase(candidate);
    };
    if (const auto match = findFocusMatch(candidates, target, uncovered, focusNotes)) {
        selection.focus = focusNotes[match->note];
        selection.matchedSkill = match->matchedSkill;
        pick(candidates.begin() + match->candidate);
    }
    while (!candidates.empty() && selection.problems.size() < 4) {
        pick(std::min_element(candidates.begin(), candidates.end(),
            [&](const Candidate &left, const Candidate &right) {
                return score(left, target, uncovered) < score(right, target, uncovered);
            }));
    }
    return selection;
}

}  // namespace practice
