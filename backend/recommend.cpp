#include "recommend.h"

#include <algorithm>
#include <cstdlib>
#include <functional>
#include <tuple>
#include <utility>

namespace practice {

namespace {

bool overlaps(const std::set<std::string> &skills, const std::set<std::string> &seen) {
    return std::any_of(skills.begin(), skills.end(), [&](const auto &key) { return seen.count(key); });
}

bool needsInteraction(const Candidate &c) {
    return c.tags.count("interactive") || c.tags.count("communication");
}

// Keep the same tie breakers in previews and sessions. A tag alone is weaker
// evidence than a matching primary topic when substituting for a diagnosis.
auto focusScore(const Candidate &c, int target, const Coverage &coverage, const std::string &topic) {
    const int distance = std::abs(c.rating - target);
    return std::make_tuple(std::max(0, distance - standardWindow), c.tried, c.coverageTopic != topic, needsInteraction(c), distance,
                           !coverage.uncovered.count(c.coverageTopic), c.lastRecommended,
                           c.rotation, c.contest, std::cref(c.index));
}

bool reserved(const Candidate &c, const FocusQueue &queue) {
    return queue.reservedProblems.count(c.id) || overlaps(c.skills, queue.reservedSkills);
}

auto groupScore(const Candidate &c, int target, const Coverage &coverage,
                const std::vector<Candidate> &picked, const FocusQueue &queue) {
    const int distance = std::abs(c.rating - target);
    bool sameTopic = false, sameSkill = false, sameContest = false;
    for (const auto &other : picked) {
        sameTopic |= other.coverageTopic == c.coverageTopic;
        sameSkill |= overlaps(c.skills, other.skills);
        sameContest |= other.contest == c.contest;
    }
    const bool gain = !sameTopic && coverage.uncovered.count(c.coverageTopic);
    // Only the last slot can stretch a further 100 points for a missing topic.
    const int radius = picked.size() == 3 && gain ? coverageWindow : standardWindow;
    const auto count = coverage.counts.find(c.coverageTopic);
    const int frequency = count == coverage.counts.end() ? 0 : count->second;
    const bool freshSkill = picked.size() < 2 && !c.skills.empty() && !overlaps(c.skills, coverage.skills);
    return std::make_tuple(distance > preferredRatingWindow ? distance : 0, c.repeated,
                           distance <= radius ? 0 : distance, reserved(c, queue), c.tried,
                           sameTopic, !gain, distance > standardWindow,
                           needsInteraction(c), sameSkill, sameContest, frequency, !freshSkill, distance,
                           c.lastRecommended, c.rotation, c.contest, std::cref(c.index));
}

}  // namespace

int Feedback::aim(int target) const {
    if (needsSupport()) return std::max(800, std::min(target, rating - standardWindow));
    // Advance one step after a clean solve. A hard-won solve calls for another
    // example at the same level, without lifting the entire group's target.
    const int step = attempts == 1 ? standardWindow : 0;
    return std::max(800, std::min(target + step, rating + step));
}

PracticePlan planPractice(int base, const std::vector<Performance> &recent) {
    PracticePlan plan{base, base};
    for (const auto &problem : recent) {
        ++plan.sample;
        plan.easy += problem.outcome == Outcome::easy;
        plan.blocked += problem.outcome == Outcome::blocked;
        if (problem.topic.empty()) continue;
        const auto record = [&](const std::string &skill) {
            auto entry = std::find_if(plan.priorities.begin(), plan.priorities.end(),
                [&](const TopicResults &r) { return r.topic == problem.topic && r.skill == skill; });
            if (entry == plan.priorities.end()) {
                plan.priorities.push_back({problem.topic, skill});
                entry = plan.priorities.end() - 1;
            }
            ++entry->sample;
            entry->blocked += problem.outcome == Outcome::blocked;
        };
        record({});
        if (!problem.skill.empty()) record(problem.skill);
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
    // Look for a specific exercise before falling back to topic-level evidence.
    std::stable_sort(topics.begin(), topics.end(), [](const TopicResults &a, const TopicResults &b) {
        if (a.skill.empty() != b.skill.empty()) return !a.skill.empty();
        return a.blocked != b.blocked ? a.blocked > b.blocked : a.sample < b.sample;
    });
    return plan;
}

std::optional<FocusMatch> findFocusMatch(const std::vector<Candidate> &candidates, int target,
                                        const Coverage &coverage, const FocusQueue &queue,
                                        std::optional<std::size_t> only) {
    for (const bool matchSkill : {true, false}) {
        for (const int window : {preferredRatingWindow, maxRatingWindow}) {
            for (std::size_t index = 0; index < queue.notes.size(); ++index) {
                if (only && index != *only) continue;
                const auto &note = queue.notes[index];
                if (matchSkill ? note.skill.empty() : note.exactMatchOnly) continue;
                const auto &feedback = note.feedback;
                const int aim = feedback ? feedback->aim(target) : target;
                const auto score = [&](const Candidate &c) {
                    return std::make_tuple(feedback ? std::abs(c.rating - aim) : 0,
                                           focusScore(c, target, coverage, note.topic));
                };
                auto best = candidates.size();
                for (std::size_t i = 0; i < candidates.size(); ++i) {
                    const auto &candidate = candidates[i];
                    if (queue.reservedProblems.count(candidate.id) ||
                        (!matchSkill && overlaps(candidate.skills, queue.reservedSkills))) continue;
                    if (feedback && feedback->needsSupport() && candidate.rating > feedback->rating) continue;
                    if (note.isRetry() && candidate.tried) continue;
                    const bool matches = matchSkill ? candidate.skills.count(note.skill) != 0
                                                   : candidate.tags.count(note.topic) != 0;
                    if (matches && candidate.id != note.problem && !candidate.repeated &&
                        std::abs(candidate.rating - target) <= window &&
                        (best == candidates.size() || score(candidate) < score(candidates[best]))) {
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
                     const Coverage &coverage, const FocusQueue &queue) {
    Selection selection;
    const int target = plan.target;
    candidates.erase(std::remove_if(candidates.begin(), candidates.end(), [&](const Candidate &candidate) {
        return std::abs(candidate.rating - target) > maxRatingWindow;
    }), candidates.end());
    const auto pick = [&](std::vector<Candidate>::iterator candidate) {
        selection.problems.push_back(std::move(*candidate));
        if (candidate != candidates.end() - 1) *candidate = std::move(candidates.back());
        candidates.pop_back();
    };
    if (const auto match = findFocusMatch(candidates, target, coverage, queue)) {
        selection.focus = queue.notes[match->note];
        selection.matchedSkill = match->matchedSkill;
        pick(candidates.begin() + match->candidate);
    } else {
        for (const auto &priority : plan.priorities) {
            auto best = candidates.end();
            for (auto it = candidates.begin(); it != candidates.end(); ++it) {
                const bool matches = priority.skill.empty() ? it->coverageTopic == priority.topic
                                                            : it->skills.count(priority.skill) != 0;
                if (!matches || it->tried || it->repeated || reserved(*it, queue) ||
                    std::abs(it->rating - target) > standardWindow) continue;
                if (best == candidates.end() || focusScore(*it, target, coverage, priority.topic) <
                                                focusScore(*best, target, coverage, priority.topic))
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
                return groupScore(left, target, coverage, selection.problems, queue) <
                       groupScore(right, target, coverage, selection.problems, queue);
            }));
    }
    return selection;
}

}  // namespace practice
