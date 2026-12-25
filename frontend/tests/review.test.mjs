import assert from "node:assert/strict";
import { test } from "node:test";
import { load, render } from "./render.mjs";

const { Materials, PracticePreview, ReviewHistory } = await load("/src/ReviewDetails.tsx");
const { ReviewSources, SourceCode } = await load("/src/ReviewSources.tsx");
const { ReviewDecision } = await load("/src/ReviewDecision.tsx");
const { evidenceChanges, ReviewEvidence, ReviewSupplement } = await load("/src/ReviewEvidence.tsx");
const { draftValues } = await load("/src/useReviewDraft.ts");
const { reviewQueueChanged, nextReviewTime } = await load("/src/reviewState.ts");
const { writeReviewOnce } = await load("/src/useReview.ts");
const { call } = await load("/src/api.ts");
const { dashboardRevisions } = await load("/src/useDashboard.ts");

test("review updates invalidate the review and training views independently of timer ticks", () => {
  const data = {today:"2026-12-24",sync:{},reviewRevision:"9007199254740992",session:{id:"1",items:[{position:1}]}};
  const before = dashboardRevisions(data);
  const after = dashboardRevisions({...data,reviewRevision:"9007199254740993"});
  assert.equal(after.revision,before.revision);
  assert.equal(after.practiceRevision,before.practiceRevision);
  assert.notEqual(after.reviewRevision,before.reviewRevision);
  data.session.items[0].elapsed = 300;
  assert.deepEqual(dashboardRevisions(data),before);
  data.session.items[0].skipped = true;
  assert.notEqual(dashboardRevisions(data).practiceRevision,before.practiceRevision);
  assert.notEqual(dashboardRevisions(data).reviewRevision,before.reviewRevision);
});

test("review acknowledgement timeout only triggers a status read and does not replay a paid job", async t => {
  const requests = [];
  const queued = {state:"running",attempt:"4",history:[]};
  t.mock.method(globalThis,"fetch",async (url,options) => {
    requests.push([url,options.method ?? "GET"]);
    assert.ok(options.signal instanceof AbortSignal);
    if (options.method === "POST") throw new DOMException("timeout","TimeoutError");
    return Response.json(queued);
  });
  const location = {id:"17",position:2};
  const result = await writeReviewOnce(() => call("/api/review",{...location,action:"analyze"}),location);
  assert.deepEqual(requests,[["/api/review","POST"],["/api/review?id=17&position=2","GET"]]);
  assert.deepEqual(result.state,queued);
  assert.match(result.error,/任务确认超时/);
  assert.equal(result.saved,false);
});

test("an unrelated spacing deadline refreshes a ready preview without a sibling panel", () => {
  const review = {history: [{schedule: "ready", preview: {next: true}}], queueReviewAfter: 120};
  assert.equal(nextReviewTime(review), 120);
  assert.equal(nextReviewTime({...review, history: [{schedule: "spacing", reviewAfter: 95}]}), 95);
  assert.equal(nextReviewTime({...review, queueRefreshAt: 80}), 80);
  assert.equal(nextReviewTime({...review, queueReviewAfter: null}), Infinity);
});

test("a lost review response triggers one full read, preserves drafts and never retries the write", async t => {
  const location = {id: "17", position: 2};
  const queued = {state: "queued", attempt: "4", history: []};
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json(queued));
  const post = t.mock.fn(async () => { throw new TypeError("disconnected"); });
  const recovered = await writeReviewOnce(post, location);
  assert.equal(recovered.saved, false);
  assert.deepEqual(recovered.state, queued);
  assert.equal(post.mock.callCount(), 1);
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, "/api/review?id=17&position=2");
  assert.equal(options.method ?? "GET", "GET");
  assert.equal(options.body, undefined);
  fetch.mock.mockImplementation(async () => { throw new TypeError("offline"); });
  const lost = await writeReviewOnce(post, location);
  assert.equal(lost.state, null);
  assert.match(lost.error, /先刷新复盘/);
  assert.equal(post.mock.callCount(), 2);
  assert.equal((await writeReviewOnce(async () => queued, location)).saved, true);
  assert.equal(fetch.mock.callCount(), 2);
});

test("sibling reviews refresh on queue changes without bouncing preview updates", () => {
  const review = {state: "diagnosis", attempt: "7", reflection: "边界", history: [],
    focus: {run: "2", state: "confirmed", revision: 1}};
  const queued = {...review, attempt: "8", state: "queued", focus: null};
  assert.equal(reviewQueueChanged(null, review), false);
  assert.equal(reviewQueueChanged(review, queued), true);
  assert.equal(reviewQueueChanged(queued, {...queued, state: "running", cloudStarted: true}), false);
  assert.equal(reviewQueueChanged(queued, {...review, attempt: "8"}), true);
  assert.equal(reviewQueueChanged(review, {...review, focus: {...review.focus, state: "dismissed"}}), true);
  assert.equal(reviewQueueChanged(review, {...review, reflection: "初始化"}), true);
  assert.equal(reviewQueueChanged(review, {...review, history: [{preview: null, previewIssue: "claimed"}]}), false);
});

test("a recovered official page replaces the snapshot only for future analyses", () => {
  const previous = {truth:{statement:{source:"cfdb"},submissions:{}}};
  const review = {perception:previous, statementInfo:{state:"fallback",source:"cfdb"}};
  assert.deepEqual(evidenceChanges(review), []);
  assert.deepEqual(evidenceChanges({...review,statementInfo:{state:"fallback",source:"luogu"}}), ["已获取洛谷转载英文题面"]);
  assert.deepEqual(evidenceChanges({...review,statementInfo:{state:"cached"}}), ["已获取官方题面"]);
  assert.equal(previous.truth.statement.source, "cfdb");
});

test("invalidated statement caches remain historical and allow a supplement", () => {
  for (const state of ["unchecked", "unavailable"]) {
    const review = {perception:{truth:{statement:{source:"cfdb"},submissions:{}}}, statement:"",
      statementInfo:{state}};
    assert.deepEqual(evidenceChanges(review), ["上次使用的题面（cfdb 英文题面快照）当前不可用"]);
    assert.match(render(ReviewSupplement, {review, disabled:false}), /补充题面/);
    assert.deepEqual(evidenceChanges({...review,perception:{truth:{statement:null,submissions:{}}}}), []);
  }
});

test("source recovery and new verdicts do not modify old review materials", () => {
  const old = { id: "123", verdict: "TESTING", hasSource: false };
  const review = {
    perception: { truth: { submissions: { timeline: [old] }, statement: {source: "luogu"} } },
    currentSubmissions: [{ ...old, verdict: "OK", hasSource: true }],
    statementInfo: { state: "cached" },
  };
  const changes = evidenceChanges(review);
  assert.deepEqual(changes, ["补齐 1 份源码", "1 次提交的判定有更新", "已获取官方题面"]);
  assert.equal(old.hasSource, false);
  const html = render(ReviewEvidence, { changes, entries: review.currentSubmissions });
  assert.match(html, /复盘材料有更新/);
  assert.match(html, /截至首次 AC/);
  assert.doesNotMatch(html, /缺少/);
  assert.match(render(ReviewEvidence, {changes: [], entries: [old, {...old, id:"124", verdict:null}]}), /2 次仍在判题/);
  assert.deepEqual(evidenceChanges({ ...review, currentSubmissions: [old], statementInfo: {state: "fallback"} }), []);
});

test("material comparison uses submission IDs and respects local clipping", () => {
  const first = { id: "10", verdict: "WRONG_ANSWER", hasSource: true };
  const review = {
    perception: { truth: { submissions: { timeline: [first] } }, userReport: { knownStatement: "" } },
    currentSubmissions: [first], statement: "additional constraints", perceptionModel: { source: "local" },
  };
  assert.deepEqual(evidenceChanges(review), []);
  const ac = { id: "9", verdict: "OK", hasSource: false };
  const changes = evidenceChanges({ ...review, currentSubmissions: [ac] });
  assert.deepEqual(changes, ["新增 1 次提交", "本次复盘的提交范围已调整"]);
  assert.match(render(ReviewEvidence, { entries: [ac], changes }), /缺少首交通过版本的源码/);
  assert.deepEqual(evidenceChanges({ ...review, perceptionModel: { source: "deepseek" } }), ["已保存的补充题面有变化"]);
  assert.deepEqual(evidenceChanges({ currentSubmissions: [first] }), []);
});

test("a cleared shared supplement can be restored as a draft only from a complete cloud report", () => {
  const review = {statement: "", statementInfo: {state:"cached"}, perceptionModel: {source:"deepseek"},
    perception: {truth: {statement:{}}, userReport: {knownStatement:"n < 10"}}};
  const editor = render(ReviewSupplement, {review});
  assert.match(editor, /上次分析的补充题面填入草稿/);
  assert.doesNotMatch(editor, /n &lt; 10/);
  assert.doesNotMatch(render(ReviewSupplement, {review, disabled:true}), /填入草稿/);
  assert.doesNotMatch(render(ReviewSupplement, {review, draft:""}), /填入草稿/);
  assert.equal(render(ReviewSupplement, {review:{...review, perceptionModel:{source:"local"}}}), "");
  const updated = {...review, statement:"new"};
  const draft = {statement: {base:"new", text:review.perception.userReport.knownStatement}};
  assert.equal(draftValues(draft, updated, false).statement, "n < 10");
  assert.equal(draftValues(draft, {...updated, statement:"changed"}, false).changedStatement, true);
});

test("identical question text does not reuse a draft from an older attempt", () => {
  const review = { attempt: "5", state: "question", result: { question: "哪里越界？" } };
  const { questionKey } = draftValues({}, review, false);
  const draft = { answer: { base: questionKey, text: "右端点" } };
  assert.equal(draftValues(draft, review, false).answer, "右端点");
  const next = draftValues(draft, { ...review, attempt: "6" }, false);
  assert.equal(next.answer, "");
  assert.equal(next.changedQuestion, true);
  assert.equal(draftValues(draft, { ...review, stale: true }, false).answer, "");
});

test("edited notes keep old questions and diagnoses readable without asking for an obsolete answer", () => {
  const review = {state:"question", stale:true, result:{question:"l < r 时怎么办？"}};
  const old = render(ReviewDecision, {review, contest:123});
  assert.match(old, /上次追问/);
  assert.match(old, /l &lt; r 时怎么办/);
  assert.doesNotMatch(old, /需要补充/);
  assert.equal(draftValues({}, review, false).question, undefined);
  const current = render(ReviewDecision, {review:{...review, stale:false}, contest:123});
  assert.match(current, /需要补充/);
  assert.doesNotMatch(current, /上次追问/);
  const diagnosis = {summary:"已核对", evidence:[{quote:"a < b", submissionId:"456", line:7}]};
  const history = render(ReviewDecision, {review:{state:"diagnosis", stale:true, result:diagnosis}, contest:123});
  assert.match(history, /上次分析 · 诊断/);
  assert.match(history, /contest\/123\/submission\/456/);
  assert.match(history, /a &lt; b/);
  const failed = render(ReviewDecision, {review:{state:"failed", stale:true, result:{summary:"超时"}}, contest:123});
  assert.match(failed, /超时/);
  assert.doesNotMatch(failed, /旧结果/);
});

test("previous materials retain their model, statement origin, and answers", () => {
  const html = render(Materials, {
    id: "7", position: 1, previous: true, model: {source: "deepseek", name: "deepseek-flash"},
    perception: {
      truth: {
        tags: [], statement: {source: "luogu", description: "a < b", truncated:true, examples: []},
        submissions: {total: 0, withSource: 0, timeline: [], adjacentDiffs: []},
      },
      userReport: {reflection: "test", answers: [{question:"哪一步？", answer:"l < r"}]},
      missing: [],
    },
  });
  assert.match(html, /上次分析材料 · 云端 DeepSeek/);
  assert.match(html, /洛谷转载英文题面/);
  assert.match(html, /历史记录未标明省略位置/);
  assert.match(html, /哪一步？/);
  assert.match(html, /l &lt; r/);
  assert.doesNotMatch(html, /官方题面缓存/);
});

test("incomplete historical timelines preserve notes without inventing a first submission", () => {
  const later = {id:"2",verdict:"OK",hasSource:true,time:12345};
  for (const timeline of [null,{},[null,later],[later],[later,later]]) {
    const perception = {truth:{submissions:{timeline,total:2}},userReport:{reflection:"原始笔记"}};
    assert.deepEqual(evidenceChanges({perception,currentSubmissions:[later]}),[]);
    const html = render(Materials,{id:"7",position:1,perception});
    assert.match(html,/历史提交时间线不完整.*原始笔记/s);
    assert.doesNotMatch(html,/首交通过版本|首次提交 #|undefined|NaN/);
  }
});

test("review timeline identifies the exact assignment window, including both boundary seconds", () => {
  const timeline = [100,101,200,201].map(time=>({id:String(time),time,verdict:"WRONG_ANSWER",hasSource:false}));
  const perception = {
    truth:{tags:[],submissions:{total:4,withSource:0,timeline,adjacentDiffs:[]}},
    userReport:{reflection:"",knownStatement:""},missing:[],
  };
  const assignment = {topic:"math",source:"automatic",rating:1200,outcome:"attempted",attempts:2};
  const show = times => render(Materials,{id:"1",position:1,
    perception:{...perception,practiceContext:{assignment:{...assignment,...times}}}});
  assert.doesNotMatch(show({}),/布置前|本次补练|后续练习/);
  assert.match(show({assignedAt:100,reassignedAt:200}),
    /#100[^<]*布置前.*#101[^<]*本次补练.*#200[^<]*本次补练.*#201[^<]*后续练习/s);
  assert.match(show({assignedAt:100}),/#201[^<]*本次补练/);
});

test("review excerpts identify omitted pairs and preserve the sample number", () => {
  const perception = {
    truth: {
      tags: [], statement: {url:"https://codeforces.com", description:"Compare", input:"constraints",
        output:"YES", truncated:true, truncatedFields:["input"], omittedExamples:2,
        examples:[{input:"1 2", output:"YES", sampleNumber:3}]},
      submissions: {total:0, withSource:0, timeline:[], adjacentDiffs:[]},
    },
    userReport: {reflection:"", knownStatement:""}, missing:[],
  };
  const html = render(Materials, {id:"1", position:1, perception});
  assert.match(html, /输入（节选）/);
  assert.match(html, /省略了 2 组样例/);
  assert.match(html, /样例 3/);
  assert.doesNotMatch(html, /样例 1|输出（节选）|历史记录未标明省略位置/);
  const review = {perception, statement:"", statementInfo:{state:"cached"}};
  assert.match(render(ReviewSupplement, {review, disabled:false}), /补充被省略的约束或样例/);
  perception.truth.statement.truncated = false;
  assert.equal(render(ReviewSupplement, {review, disabled:false}), "");
});

test("first submission and first AC stay distinguishable with a diff", () => {
  const html = render(Materials, {
    id: "8", position: 2, previous: false,
    perception: {
      truth: {tags: [], submissions: {
        total: 2, withSource: 2,
        timeline: [{id:"1", time:1, verdict:"WRONG_ANSWER", hasSource:true}, {id:"2", time:2, verdict:"OK", hasSource:true}],
        adjacentDiffs: [{before:"1", after:"2", diff:"- 0\n+ 1"}],
        sourceSnapshot: {submissionId:"1", verdict:"WRONG_ANSWER", citations:[{line:2,quote:"int n;"}]},
      }},
      userReport: {reflection: ""}, missing: [],
    },
  });
  assert.match(html, /提交 #1 的源码/);
  assert.match(html, /通过版本 #2 的源码/);
  assert.match(html, /#1 到 #2 的相邻改动/);
  assert.doesNotMatch(html, /上次分析材料/);
});

test("only analyzed versions are offered and a first-try AC has one source", () => {
  const first = { id: "51", verdict: "WRONG_ANSWER", hasSource: true };
  const ac = { id: "52", verdict: "OK", hasSource: true };
  const sources = timeline => render(ReviewSources, {
    id: "33", position: 3, submissions: {timeline}, evidence: [{submissionId: "51", line: 2}],
  });
  const pair = sources([first, ac]);
  assert.match(pair, /首次提交 #51 的源码 · 已标出引用行/);
  assert.match(pair, /通过版本 #52 的源码<\/summary>/);
  const single = sources([ac]);
  assert.match(single, /首交通过版本 #52/);
  assert.equal(single.match(/<summary>/g).length, 1);
  assert.doesNotMatch(sources([{...first, hasSource:false}, ac]), /#51/);
  assert.equal(sources([]), "");
});

test("source line highlighting preserves empty lines and escapes code", () => {
  const html = render(SourceCode, { source: "int main() {\r\n\r\n  if (x < y) return 1;\r\n}",
    highlighted: new Set([3, 0, 100]) });
  assert.match(html, /定位引用.*第 3 行/);
  assert.doesNotMatch(html, /第 0 行|第 100 行/);
  assert.equal(html.match(/data-line=/g).length, 4);
  assert.equal(html.match(/cited-line/g).length, 1);
  assert.match(html, /data-line="3" class="cited-line">  if \(x &lt; y\)/);
});

test("only scheduled review history displays an upcoming exercise", () => {
  assert.equal(render(ReviewHistory, {history: []}), "");
  const entry = {runId: 1, topic: "math", choiceSource: "automatic", contest: 108, index: "B",
    problem: "Datatypes", variantStatus: "unassigned", schedule: "reviewing"};
  const waiting = render(ReviewHistory, {history: [entry]});
  assert.match(waiting, /暂缓安排补练/);
  assert.doesNotMatch(waiting, /预计下组/);
  const ready = render(ReviewHistory, {history: [{...entry, schedule: "ready",
    preview: {next: true, contest: 1, index:"A", title:"Example", matchedSkill:true, rating:1000}}]});
  assert.match(ready, /预计下组优先安排/);
  assert.match(ready, /problemset\/problem\/1\/A/);
});

test("unavailable previews explain conflicts, small pools and ordinary misses", () => {
  const entry = {runId: 2, topic: "geometry", choiceSource: "automatic", contest: 3, index: "B",
    problem: "Triangles", variantStatus: "unassigned", schedule: "ready", preview: null};
  for (const [previewIssue, reason] of [
    ["claimed", /优先留给其他补练/], ["smallPool", /可用题目不足 4 道/], [undefined, /难度和去重条件/],
  ]) {
    const history = render(ReviewHistory, {history: [{...entry, previewIssue}]});
    assert.match(history, reason);
    assert.doesNotMatch(history, /预计下组|可安排补练|候选变式/);
  }
  assert.equal(render(PracticePreview, {entry: {...entry, preview: undefined}}), "");
});

test("a later candidate retains its own task without promising the next slot", () => {
  const preview = {next: false, contest: 42, index: "C", title: "Prefix", rating: 1300, matchedSkill: true,
    commonMistake: "漏掉空前缀", variant: {reason: "需要处理等号", task: "手算前两个下标"}};
  const html = render(PracticePreview, {entry: {preview}});
  assert.match(html, /候选变式/);
  assert.doesNotMatch(html, /预计下组/);
  assert.match(html, /手算前两个下标/);
  assert.match(html, /漏掉空前缀/);
});
