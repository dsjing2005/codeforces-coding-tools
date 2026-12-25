#include "focus_plan.h"

#include <algorithm>
#include <cstdlib>
#include <functional>
#include <limits>
#include <tuple>

namespace practice {
namespace {

constexpr auto unranked = std::numeric_limits<std::size_t>::max();

std::size_t suggestionRank(const FocusNote &note, const Candidate &candidate) {
    if (candidate.tried || candidate.repeated || candidate.needsInteraction() || !candidate.skills.count(note.skill)) return unranked;
    for (std::size_t i = 0; i < note.suggestions.size(); ++i)
        if (note.suggestions[i].problem == candidate.id) return i;
    return unranked;
}

// Keep the same tie breakers in previews and sessions. A tag alone is weaker
// evidence than a matching primary topic when substituting for a diagnosis.
auto focusScore(const Candidate &c, int target, const Coverage &coverage, const std::string &topic,
                std::size_t rank = unranked, bool scarce = false) {
    const int distance = std::abs(c.rating - target);
    return std::make_tuple(std::max(0, distance - standardWindow), c.tried, c.coverageTopic != topic,
                           c.needsInteraction(), rank, distance,
                           !coverage.uncovered.count(c.coverageTopic), scarce, c.lastRecommended,
                           c.rotation, c.contest, std::cref(c.index));
}

using Index = std::map<std::string, std::vector<std::size_t>>;

bool eligibleFor(const Candidate &candidate, const FocusNote &note) {
    if (candidate.id == note.problem || (note.isRetry() && candidate.tried)) return false;
    return !note.feedback || !note.feedback->needsSupport() || candidate.rating <= note.feedback->rating;
}

// Index only requested skills and tags. A multi-tag problem may be offered in
// several lists, but only one note can claim it during the current plan.
void indexPool(const std::vector<Candidate> &pool, const FocusQueue &queue, int target,
               Index &skills, Index &topics) {
    for (const auto &note : queue.notes) {
        if (!note.skill.empty()) skills.try_emplace(note.skill);
        if (!note.exactMatchOnly) topics.try_emplace(note.topic);
    }
    for (std::size_t i = 0; i < pool.size(); ++i) {
        const auto &c = pool[i];
        if (c.repeated || std::abs(c.rating - target) > maxRatingWindow || queue.reservedProblems.count(c.id))
            continue;
        for (const auto &key : c.skills) {
            auto it = skills.find(key);
            if (it != skills.end()) it->second.push_back(i);
        }
        if (topics.empty() || queue.reserved(c)) continue;
        for (const auto &tag : c.tags) {
            auto it = topics.find(tag);
            if (it != topics.end()) it->second.push_back(i);
        }
    }
}

}  // namespace

const Suggestion *FocusNote::suggestionFor(const Candidate &c) const {
    const auto rank = suggestionRank(*this, c);
    return rank == unranked ? nullptr : &suggestions[rank];
}

int Feedback::aim(int target) const {
    if (needsSupport()) return std::max(800, std::min(target, rating - standardWindow));
    // Advance one step after a clean solve. A hard-won solve calls for another
    // example at the same level, without lifting the entire group's target.
    const int step = attempts == 1 && pending == 0 ? standardWindow : 0;
    return std::max(800, std::min(target + step, rating + step));
}

FocusPlan planFocus(const std::vector<Candidate> &candidates, const PracticePlan &plan,
                    const Coverage &coverage, const FocusQueue &queue) {
    FocusPlan result;
    result.matches.resize(queue.notes.size());
    const int target = plan.target;
    Index skills, topics;
    if (!queue.notes.empty()) indexPool(candidates, queue, target, skills, topics);
    // A later note may have a tighter difficulty cap or require a fresh problem.
    // Track its actual alternatives as earlier notes claim shared exercises.
    std::vector<std::size_t> remaining(queue.notes.size());
    std::map<std::size_t, std::vector<std::size_t>> interested;
    for (std::size_t n = 0; n < queue.notes.size(); ++n) {
        const auto &note = queue.notes[n];
        if (note.skill.empty()) continue;
        for (const auto i : skills.at(note.skill)) {
            if (!eligibleFor(candidates[i], note)) continue;
            interested[i].push_back(n);
            ++remaining[n];
        }
    }
    for (const bool matchSkill : {true, false}) {
        const auto &index = matchSkill ? skills : topics;
        if (index.empty()) continue;
        for (const int window : {standardWindow, preferredRatingWindow, maxRatingWindow}) {
            for (std::size_t n = 0; n < queue.notes.size(); ++n) {
                const auto &note = queue.notes[n];
                if (result.matches[n] || (!matchSkill && note.exactMatchOnly)) continue;
                const auto options = index.find(matchSkill ? note.skill : note.topic);
                if (options == index.end()) continue;
                const auto &feedback = note.feedback;
                const int aim = feedback ? feedback->aim(target) : target;
                if (window == standardWindow && std::abs(aim - target) > window) continue;
                const auto score = [&](std::size_t index) {
                    const auto &c = candidates[index];
                    const auto other = interested.find(index);
                    const bool scarce = matchSkill && other != interested.end() &&
                        std::any_of(other->second.begin(), other->second.end(), [&](std::size_t owner) {
                            return owner != n && !result.matches[owner] && remaining[owner] == 1;
                        });
                    return std::make_tuple(feedback ? std::abs(c.rating - aim) : 0,
                                           focusScore(c, target, coverage, note.topic,
                                                      matchSkill ? suggestionRank(note, c) : unranked,
                                                      scarce));
                };
                std::optional<std::size_t> best;
                for (const auto i : options->second) {
                    const auto &c = candidates[i];
                    if (!eligibleFor(c, note) ||
                        std::abs(c.rating - target) > window ||
                        (window == standardWindow && std::abs(c.rating - aim) > window)) continue;
                    if (result.held.count(c.id)) {
                        result.contended.insert(n);
                        continue;
                    }
                    if (!best || score(i) < score(*best)) best = i;
                }
                if (!best) continue;
                const FocusMatch match{*best, n, matchSkill};
                result.matches[n] = match;
                result.contended.erase(n);
                result.held.insert(candidates[*best].id);
                if (matchSkill) {
                    for (const auto owner : interested.at(*best)) --remaining[owner];
                }
                if (!result.next) result.next = match;
            }
        }
    }
    if (!result.next) {
        for (const auto &priority : plan.priorities) {
            auto best = candidates.end();
            for (auto it = candidates.begin(); it != candidates.end(); ++it) {
                const bool matches = priority.skill.empty() ? it->coverageTopic == priority.topic
                                                            : it->skills.count(priority.skill) != 0;
                if (!matches || it->tried || it->repeated || queue.reserved(*it) ||
                    std::abs(it->rating - target) > standardWindow) continue;
                if (best == candidates.end() || focusScore(*it, target, coverage, priority.topic) <
                                                focusScore(*best, target, coverage, priority.topic))
                    best = it;
            }
            if (best == candidates.end()) continue;
            result.reinforcement = Reinforcement{static_cast<std::size_t>(best - candidates.begin()), priority};
            break;
        }
    }
    return result;
}

}  // namespace practice
