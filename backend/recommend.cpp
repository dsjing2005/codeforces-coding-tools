#include "recommend.h"

#include <algorithm>
#include <cstdlib>
#include <tuple>

namespace practice {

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

Selection chooseFour(std::vector<Candidate> candidates, int target,
                     std::set<std::string> uncovered, const std::vector<FocusNote> &focusNotes) {
    Selection selection;
    const auto score = [&](const Candidate &candidate) {
        const int distance = std::abs(candidate.rating - target);
        const auto gain = std::count_if(candidate.tags.begin(), candidate.tags.end(),
            [&](const std::string &tag) { return uncovered.count(tag) != 0; });
        return std::make_tuple(distance > 200 ? distance : 0, candidate.repeated,
                               -gain, distance, candidate.tried,
                               candidate.lastRecommended, candidate.contest, candidate.index);
    };
    const auto pick = [&](std::vector<Candidate>::iterator candidate) {
        for (const auto &tag : candidate->tags) {
            uncovered.erase(tag);
        }
        selection.problems.push_back(std::move(*candidate));
        candidates.erase(candidate);
    };

    for (const auto &note : focusNotes) {
        auto best = candidates.end();
        for (auto candidate = candidates.begin(); candidate != candidates.end(); ++candidate) {
            if (candidate->id != note.problem && !candidate->repeated &&
                std::abs(candidate->rating - target) <= 200 && candidate->tags.count(note.topic) &&
                (best == candidates.end() || score(*candidate) < score(*best))) {
                best = candidate;
            }
        }
        if (best != candidates.end()) {
            selection.focus = note;
            pick(best);
            break;
        }
    }
    while (!candidates.empty() && selection.problems.size() < 4) {
        pick(std::min_element(candidates.begin(), candidates.end(),
            [&](const Candidate &left, const Candidate &right) {
                return score(left) < score(right);
            }));
    }
    return selection;
}

}  // namespace practice
