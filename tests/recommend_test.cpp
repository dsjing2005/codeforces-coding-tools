#include "focus_plan.h"
#include "reflection.h"

#include <algorithm>
#include <iostream>
#include <stdexcept>

namespace {
using namespace practice;

void check(bool ok, const char *message) {
    if (!ok) throw std::runtime_error(message);
}

Candidate problem(int id, int rating, bool marked = true) {
    Candidate c{};
    c.contest = c.id = id;
    c.index = "A";
    c.rating = rating;
    c.coverageTopic = "dp";
    c.tags.insert("dp");
    if (marked) c.skills.insert("transition");
    return c;
}

void reflections() {
    for (const auto *text : {"我以前没用过单调栈，这题不知道什么时候弹栈", "没有使用过单调栈", "没用好单调栈"}) {
        const auto hints = reportPoints(text);
        check(hints.excluded.empty() && hints.mentioned.size() == 1 &&
              hints.mentioned.front().skill == "data_structures_monotonic_stack", "unfamiliar skill ruled out");
    }
    const auto correction = "不是卡在单调栈，而是卡在二分图染色";
    const auto points = weakPoints(correction);
    check(points.size() == 1 && points.front().skill == "graphs_coloring", "saved note ignored correction");
    const auto hints = reportPoints(correction);
    check(hints.excluded.size() == 1 && hints.excluded.front().skill == "data_structures_monotonic_stack" &&
          hints.difficulties.size() == 1 && hints.difficulties.front().skill == "graphs_coloring",
          "model hints ignored correction");
    check(!reportPoints("本题没用单调栈").excluded.empty(), "explicit exclusion lost");
    check(weakPoints("不是不会二分，边界更新没卡住").empty(), "negation scheduled a note");
}

void difficulty() {
    std::vector<Performance> recent(4, {"dp", Outcome::blocked, "transition"});
    check(planPractice(1200, recent).target == 1200 && planPractice(1200, recent).priorities.empty(),
          "small sample adjusted the plan");
    recent.push_back({"dp", Outcome::easy, "transition"});
    const auto plan = planPractice(1200, recent);
    check(plan.target == 1100 && plan.blocked == 4 && plan.easy == 1 && plan.sample == 5 &&
          plan.priorities.size() == 2 && plan.priorities.front().skill == "transition", "blocked threshold");
    check(planPractice(800, recent).target == 800, "difficulty below floor");
    recent.assign(7, {"math", Outcome::easy, ""});
    recent.resize(10, {"dp", Outcome::neutral, ""});
    check(planPractice(1200, recent).target == 1300, "70 percent threshold");
    recent.back().outcome = Outcome::blocked;
    recent.front().outcome = Outcome::neutral;
    check(planPractice(1200, recent).target == 1200, "premature promotion");
}

void ranking() {
    FocusNote note{1, 1, 10, "dp", 41, "transition", true};
    note.suggestions = {{11, "first", "task A"}, {12, "backup", "task B"}};
    FocusQueue queue{{note}, {"transition"}, {10}};
    const PracticePlan plan{1200, 1200};
    const Coverage coverage{};
    std::vector<Candidate> pool{problem(10,1200), problem(11,1300), problem(12,1100),
                                problem(13,1200), problem(14,1200,false)};
    const auto expect = [&](int id, const char *task) {
        const auto preview = planFocus(pool, plan, coverage, queue).next;
        const auto group = chooseFour(pool, plan, coverage, queue);
        check(preview && pool[preview->candidate].id == id, "unexpected preview");
        check(group.matchedSkill && group.problems.front().id == id, "preview disagrees with first slot");
        const auto *suggestion = group.focus.suggestionFor(group.problems.front());
        check(task ? suggestion && suggestion->task == task : !suggestion, "mismatched exercise instructions");
    };
    expect(11, "task A");
    pool[1].tried = true;
    expect(12, "task B");
    pool[1].tried = false;
    pool[1].repeated = true;
    expect(12, "task B");
    pool[1].repeated = false;
    queue.reservedProblems.insert(11);
    expect(12, "task B");
    queue.reservedProblems.clear();
    pool[1].skills.clear();
    pool[2].skills.clear();
    expect(13, nullptr);
    pool[1] = problem(11,1300);
    pool[2] = problem(12,1100);
    auto &feedback = queue.notes.front().feedback;
    feedback = Feedback{2,1,20,"A",1200,3,"blocked"};
    expect(12, "task B");
    feedback->outcome = "accepted";
    expect(13, nullptr);
    feedback->attempts = 1;
    expect(11, "task A");
    feedback->pending = 1;
    expect(13, nullptr);
    feedback->pending = 0;
    feedback->rating = 900;
    pool.push_back(problem(15,1000));
    expect(15, nullptr);
    feedback->outcome = "skipped";
    check(feedback->aim(1200) == 800, "unsupported difficulty floor");
    check(!planFocus(pool,plan,coverage,queue).next, "assigned a harder retry");
    feedback.reset();
    check(!planFocus({problem(10,1200),problem(14,1200,false),problem(16,1900)},plan,coverage,queue).next,
          "exact diagnosis fell back to origin, tag or out-of-window problem");
}

void reservations() {
    const PracticePlan plan{1200,1200};
    FocusQueue queue{{}, {"transition"}, {5}};
    std::vector<Candidate> pool{problem(1,1200,false),problem(2,1200,false),problem(3,1200,false),
                                problem(4,1400,false),problem(5,1200,false),problem(6,1200)};
    const auto group = chooseFour(pool,plan,{},queue);
    check(group.problems.size()==4 && std::all_of(group.problems.begin(),group.problems.end(),
          [](const Candidate &c) { return c.id <= 4; }), "regular slot consumed a reserved problem");
    pool.erase(pool.begin()+3);
    check(chooseFour(pool,plan,{},queue).problems.size()==4, "sparse catalog lost a group");
}

void competingNotes() {
    const PracticePlan plan{1200,1200};
    FocusQueue queue{{
        {1,1,101,"dp",41,""},
        {1,2,102,"dp",42,"transition",true},
        {1,3,103,"dp",43,""},
    }, {"transition"}, {101,102,103}};
    std::vector<Candidate> pool{problem(1,1200),problem(2,1200,false),problem(3,1300,false)};
    for (int id : {4,5,6}) {
        auto filler = problem(id,1200,false);
        filler.tags = {"math"};
        filler.coverageTopic = "math";
        pool.push_back(filler);
    }
    const auto checkPlan = [&] {
        const auto focus = planFocus(pool, plan, {}, queue);
        check(focus.next && focus.next->note == 1 && focus.next->matchedSkill, "topic beat exact diagnosis");
        check(focus.held.size() == 3 && focus.matches[0] && focus.matches[2], "duplicate preview");
        check(pool[focus.matches[0]->candidate].id == 2 && pool[focus.matches[2]->candidate].id == 3,
              "queue did not resolve overlapping previews");
        const auto group = chooseFour(pool,plan,{},queue);
        check(group.focus.diagnosisRun == 42 && group.problems.front().id == 1, "next preview disagrees with group");
        check(group.problems.size() == 4 && std::all_of(group.problems.begin()+1, group.problems.end(),
              [](const Candidate &c) { return c.id >= 4; }), "consumed a queued topic as filler");
    };
    checkPlan();
    std::reverse(pool.begin(),pool.end());
    checkPlan();
    auto third = std::find_if(pool.begin(),pool.end(),[](const Candidate &c) { return c.id == 3; });
    check(third != pool.end(), "missing test candidate");
    third->repeated = true;
    const auto limited = planFocus(pool,plan,{},queue);
    check(!limited.matches[2] && limited.contended.count(2), "shared last candidate was promised twice");
    third->repeated = false;
    third->rating = 1500;
    const auto wider = planFocus(pool,plan,{},queue);
    check(wider.matches[2] && !wider.contended.count(2), "did not reconsider at wider window");
    pool.erase(std::remove_if(pool.begin(),pool.end(),[](const Candidate &c) { return c.id > 4; }),pool.end());
    const auto sparse = chooseFour(pool,plan,{},queue);
    check(sparse.problems.size() == 4 && sparse.problems.front().id == 1,
          "temporary holds prevented forming a group");
}

void constrainedAlternatives() {
    const PracticePlan plan{1200,1200};
    FocusQueue queue{{
        {1,1,101,"dp",41,"transition",true},
        {1,2,102,"dp",42,"states",true,Feedback{2,1,20,"A",1200,3,"blocked"}},
    }, {"transition","states"}, {101,102}};
    auto shared = problem(1,1200);
    shared.skills.insert("states");
    auto alternate = problem(2,1300,false);
    alternate.skills.insert("states");
    std::vector<Candidate> pool{shared, alternate, problem(3,1200), problem(4,1200,false)};
    const auto checkPair = [&] {
        const auto focus = planFocus(pool,plan,{},queue);
        check(focus.matches[0] && focus.matches[1] && pool[focus.matches[0]->candidate].id == 3 &&
              pool[focus.matches[1]->candidate].id == 1, "an unusable alternative hid the only eligible variant");
        check(chooseFour(pool,plan,{},queue).problems.front().id == 3, "first slot disagreed with preview");
    };
    checkPair();
    pool[1].rating = 1200;
    pool[1].tried = true;
    queue.notes[1].diagnosisRun = 0;
    checkPair();
    pool[1].tried = false;
    pool[1].skills.insert("prefix");
    queue.notes.insert(queue.notes.begin(), FocusNote{1,3,103,"dp",43,"prefix",true});
    for (int pass = 0; pass < 2; ++pass) {
        const auto focus = planFocus(pool,plan,{},queue);
        check(focus.held.size() == 3 && pool[focus.next->candidate].id == 2,
              "an earlier assignment did not update scarcity");
        std::reverse(pool.begin(),pool.end());
    }
}

void competingSuggestions() {
    const PracticePlan plan{1200,1200};
    FocusQueue queue{{
        {1,1,101,"dp",41,"transition",true},
        {1,2,102,"dp",42,"states",true},
    }, {"transition","states"}, {101,102}};
    queue.notes[1].suggestions = {{1,"preferred","first"}, {2,"alternative","second"}};
    auto shared = problem(1,1200);
    shared.skills.insert("states");
    auto backup = problem(2,1200,false);
    backup.skills.insert("states");
    const std::vector<Candidate> pool{shared, backup};
    const auto focus = planFocus(pool,plan,{},queue);
    check(focus.matches[1] && focus.matches[1]->candidate == 1, "multi-skill candidate double booked");
    const auto *advice = queue.notes[1].suggestionFor(pool[focus.matches[1]->candidate]);
    check(advice && advice->task == "second", "lost alternative task");
    backup.tags.insert("interactive");
    check(!queue.notes[1].suggestionFor(backup), "kept stale advice for an interactive problem");
    std::vector<Candidate> scarce{shared, problem(3,1200)};
    for (int pass = 0; pass < 2; ++pass) {
        const auto paired = planFocus(scarce,plan,{},queue);
        check(paired.matches[0] && paired.matches[1] && scarce[paired.matches[0]->candidate].id == 3 &&
              scarce[paired.matches[1]->candidate].id == 1, "rotation consumed another skill's sole option");
        std::reverse(scarce.begin(),scarce.end());
    }
    queue.notes[0].suggestions = {{1,"priority","specific exercise"}};
    const auto ranked = planFocus(scarce,plan,{},queue);
    check(ranked.matches[0] && ranked.matches[0]->candidate == 0 && ranked.contended.count(1),
          "scarcity tie-break displaced the first diagnosis's cloud preference");
}
}  // namespace

int main() {
    try {
        reflections();
        difficulty();
        ranking();
        reservations();
        competingNotes();
        competingSuggestions();
        constrainedAlternatives();
    } catch (const std::exception &error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
