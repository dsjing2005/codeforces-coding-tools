#include "focus_plan.h"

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

auto groupScore(const Candidate &c, int target, const Coverage &coverage,
                const std::vector<Candidate> &picked, const FocusQueue &queue, const FocusPlan &focus) {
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
    // Don't consume a future follow-up as filler when another fresh problem
    // is available within 200 points. Keep a fallback for sparse catalogs.
    return std::make_tuple(distance > preferredRatingWindow ? distance : 0, c.repeated,
                           distance > coverageWindow ? distance : 0, focus.held.count(c.id) != 0, queue.reserved(c),
                           distance <= radius ? 0 : distance, c.tried,
                           sameTopic, !gain, distance > standardWindow,
                           c.needsInteraction(), sameSkill, sameContest, frequency, !freshSkill, distance,
                           c.lastRecommended, c.rotation, c.contest, std::cref(c.index));
}

}  // namespace

bool FocusQueue::reserved(const Candidate &c) const {
    return reservedProblems.count(c.id) || overlaps(c.skills, reservedSkills);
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
    const auto focus = planFocus(candidates, plan, coverage, queue);
    if (const auto &match = focus.next) {
        selection.focus = queue.notes[match->note];
        selection.matchedSkill = match->matchedSkill;
        pick(candidates.begin() + match->candidate);
    } else if (const auto &fallback = focus.reinforcement) {
        selection.reinforcement = fallback->priority;
        pick(candidates.begin() + fallback->candidate);
    }
    while (!candidates.empty() && selection.problems.size() < 4) {
        pick(std::min_element(candidates.begin(), candidates.end(),
            [&](const Candidate &left, const Candidate &right) {
                return groupScore(left, target, coverage, selection.problems, queue, focus) <
                       groupScore(right, target, coverage, selection.problems, queue, focus);
            }));
    }
    return selection;
}

}  // namespace practice
