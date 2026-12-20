import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { call, problemUrl, usePolling } from "./api";
import { PracticeFeedback, type Feedback } from "./PracticeFeedback";
import { choiceLabels, ReviewFocus, targetLabel, type Focus, type Target } from "./ReviewFocus";
import { topicLabels } from "./useDashboard";

type Evidence = { submissionId?: string; quote: string; side?: "-" | "+"; line?: number; source?: "reflection" | "answer" };
type Decision = {
  summary?: string; practice?: string; question?: string; topic?: string;
  skillLabel?: string; skillReason?: string; skills?: string[]; evidence?: Evidence[];
};
type Material = {
  practiceContext?: {
    assignment?: Target & { outcome: Related["variantStatus"]; rating: number; attempts: number; origin?: string };
    previousChoice?: Target;
  };
  truth: { tags: string[]; statement?: {
    url: string; description: string; input: string; output: string; truncated: boolean;
    examples: { input: string; output: string }[];
  } | null; submissions: { total: number; withSource: number;
    timeline: { id: string; time: number; verdict: string | null; hasSource: boolean }[];
    adjacentDiffs: { before: string; after: string; diff: string; truncated: boolean }[];
    sourceSnapshot?: { submissionId: string; verdict: string; truncated: boolean;
      citations: { line: number; quote: string }[];
    };
  } };
  userReport: { reflection: string; knownStatement: string };
  missing: string[];
};
type Related = {
  runId: number;
  choiceSource: Target["source"];
  origin: boolean;
  topic: string; issueKey: string; problem: string; contest: number; index: string;
  session: string; position: number;
  variantStatus: "unassigned" | "assigned" | "attempted" | "accepted" | "skipped" | "blocked" | "judging";
  reviewAfter?: number | null;
  acceptedVariants: number; roundAccepted: number; schedule: keyof typeof scheduleLabels;
  variantContest: number | null; variantIndex: string | null;
  variantTitle: string | null;
  skillLabel: string | null; variantSkillLabel: string | null;
  model?: ModelSelection | null;
  preview?: { contest: number; index: string; title: string; rating: number; matchedSkill: boolean;
    commonMistake?: string | null; next: boolean; feedback?: Feedback;
  } | null;
};
type ReviewState = {
  state: "idle" | "queued" | "running" | "diagnosis" | "question" | "insufficient" | "failed" | "cancelled" | "cloud_unknown";
  attempt?: string;
  model?: ModelSelection | null;
  cloudStarted?: boolean;
  reflection: string;
  statement: string;
  stale?: boolean;
  result?: Decision | null;
  previousDiagnosis?: Decision | null;
  perception?: Material | null;
  answers?: { question: string; answer: string }[];
  answerStart?: number;
  history: Related[];
  focus?: Focus | null;
};

export const reviewStates: Record<ReviewState["state"], string> = {
  idle: "", queued: "排队中", running: "分析中", diagnosis: "诊断",
  question: "需要补充", insufficient: "证据不足", failed: "分析未完成",
  cancelled: "已取消", cloud_unknown: "云端调用中断",
};
const issueNames: Record<string, string> = {
  boundary_update: "区间边界更新", initialization: "初始化", state_transition: "状态转移",
  invariant: "不变量", complexity: "复杂度", implementation: "实现细节", other: "其他卡点",
};
const variantStatus: Record<Related["variantStatus"], string> = {
  unassigned: "待安排补练", assigned: "已安排补练", attempted: "补练已提交", accepted: "补练已 AC",
  skipped: "补练已跳过", blocked: "补练多次未通过", judging: "补练等待判题",
};
const scheduleLabels = {
  ready: "可安排补练", pending: "先完成已布置的补练", complete: "本轮已完成，暂停追加",
  spacing: "等待间隔复习",
  reassess: "连续两道补练受阻，暂停追加",
  topic_done: "已通过同主题题目", expired: "已超过 14 天补练期",
  inactive: "历史诊断", superseded: "按同考点的较新诊断安排",
};
const submissionDate = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short" });

type ReviewLocation = { id: string; position: number };

function AcceptedSource({ id, position, submissionId }: ReviewLocation & { submissionId: string }) {
  const [source, setSource] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    if (source !== null || loading) return;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ id, position: String(position), submission: submissionId });
      const result = await call<{ source: string }>(`/api/review/source?${params}`);
      setSource(result.source);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return <details onToggle={(event) => { if (event.currentTarget.open) void load(); }}>
    <summary>通过版本 #{submissionId} 的源码</summary>
    {loading && <p role="status">正在读取完整源码…</p>}
    {error && <p role="alert">{error} <button type="button" className="button small subtle"
      onClick={() => void load()}>重试</button></p>}
    {source !== null && <pre><code>{source}</code></pre>}
  </details>;
}

function Materials({ perception, id, position }: ReviewLocation & { perception: Material }) {
  const { truth, userReport, missing } = perception;
  const { assignment, previousChoice } = perception.practiceContext ?? {};
  const { statement, submissions } = truth;
  const snapshot = submissions.sourceSnapshot;
  const acceptedId = snapshot?.verdict === "OK" ? snapshot.submissionId :
    submissions.timeline.find((entry) => entry.verdict === "OK" && entry.hasSource)?.id;
  return <details className="review-materials">
    <summary>分析材料</summary>
    {assignment && <p><strong>本次分析时的补练目标</strong>　{targetLabel(assignment)} · {choiceLabels[assignment.source]}
      {assignment.origin && ` · 原题 ${assignment.origin}`} · {assignment.rating} 分 · {variantStatus[assignment.outcome]}
      {assignment.attempts > 0 && ` · 有效提交 ${assignment.attempts} 次`}</p>}
    {previousChoice && <p><strong>这份想法上次确认的方向</strong>　{targetLabel(previousChoice)} · {choiceLabels[previousChoice.source]}</p>}
    <p><strong>提交事实</strong>　{submissions.total} 次提交，{submissions.withSource} 份原始源码，
      {submissions.adjacentDiffs.length} 段相邻改动</p>
    {truth.tags.length > 0 && <p>题目标签　{truth.tags.join("、")}</p>}
    {statement && <details>
      <summary>官方题面{statement.truncated ? "（节选）" : ""}</summary>
      <p className="review-text">{statement.description}</p>
      <p className="review-text"><strong>输入</strong>　{statement.input}</p>
      <p className="review-text"><strong>输出</strong>　{statement.output}</p>
      {statement.examples.map((example, index) => <div key={index}>
        <strong>样例 {index + 1}</strong>
        <p>输入</p><pre>{example.input}</pre>
        <p>输出</p><pre>{example.output}</pre>
      </div>)}
      <p><a href={statement.url} target="_blank" rel="noreferrer">查看 Codeforces 原题</a></p>
    </details>}
    <ul className="review-timeline">{submissions.timeline.map((entry) => <li key={entry.id}>
      #{entry.id} · {submissionDate.format(entry.time * 1000)} · {entry.verdict ?? "判定中"}
      {entry.hasSource ? " · 有源码" : ""}
    </li>)}</ul>
    {submissions.adjacentDiffs.map((item) => <details key={item.after}>
      <summary>#{item.before} 到 #{item.after} 的相邻改动{item.truncated ? "（节选）" : ""}</summary>
      <pre>{item.diff}</pre>
    </details>)}
    {acceptedId && <AcceptedSource key={`${id}/${position}/${acceptedId}`}
      id={id} position={position} submissionId={acceptedId} />}
    {snapshot && snapshot.verdict !== "OK" && <details>
      <summary>提交 #{snapshot.submissionId} 的源码{snapshot.truncated ? "（节选）" : ""}</summary>
      <pre>{snapshot.citations.map(({ line, quote }) => line + "  " + quote).join("\n")}</pre>
    </details>}
    {userReport.reflection && <p className="review-text"><strong>用户自述</strong>　{userReport.reflection}</p>}
    {userReport.knownStatement && <p className="review-text"><strong>已知题意</strong>　{userReport.knownStatement}</p>}
    {missing.length > 0 && <p><strong>缺失信息</strong>　{missing.join("、")}</p>}
  </details>;
}

type ReviewProps = ReviewLocation & { contest: number; nextModel: ModelSelection; revision: string };

type Draft = Partial<Record<"reflection" | "statement" | "answer", { base: string; text: string }>>;

function readDraft(key: string): Draft {
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) ?? "{}");
    const draft: Draft = {};
    for (const field of ["reflection", "statement", "answer"] as const) {
      const value = stored?.[field];
      if (typeof value?.text === "string" && typeof value.base === "string") draft[field] = value;
    }
    return draft;
  } catch {
    return {};
  }
}

type PendingReview = { pending: true; attempt: string; state: "queued" | "running"; cloudStarted: boolean };

function ReviewContent({ id, position, contest, nextModel, draft, updateDraft, storageError, revision, expanded }: ReviewProps & {
  draft: Draft; updateDraft: (next: Draft) => void; storageError: boolean; expanded: boolean;
}) {
  const [review, setReview] = useState<ReviewState | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const pending = review?.state === "queued" || review?.state === "running";
  const sequence = useRef(0);
  const read = useCallback(async (attempt?: string) => {
    const request = ++sequence.current;
    try {
      const params = new URLSearchParams({ id, position: String(position) });
      if (attempt) params.set("pendingAttempt", attempt);
      const state = await call<ReviewState | PendingReview>(`/api/review?${params}`);
      if (request !== sequence.current) return;
      if ("pending" in state) {
        setReview(previous => previous?.attempt === state.attempt
          ? { ...previous, state: state.state, cloudStarted: state.cloudStarted } : previous);
      } else setReview(state);
      setError("");
    } catch (failure) {
      if (request === sequence.current) setError((failure as Error).message);
    }
  }, [id, position]);
  const lastRead = useRef<string | null>(null);
  useEffect(() => {
    if (!expanded || busy || pending || lastRead.current === revision) return;
    lastRead.current = revision;
    void read();
  }, [read, revision, expanded, busy, pending]);
  useEffect(() => () => { ++sequence.current; lastRead.current = null; }, [read]);
  const poll = useCallback(() => read(review?.attempt), [read, review?.attempt]);
  usePolling(poll, 2300, pending && !busy, false);
  useEffect(() => {
    if (!expanded || pending || busy) return;
    const next = Math.min(...(review?.history ?? []).map(entry => entry.reviewAfter ?? Infinity));
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => void read(), Math.max(1000, next * 1000 - Date.now() + 1000));
    return () => window.clearTimeout(timer);
  }, [expanded, pending, busy, review, read]);

  async function cancel() {
    if (!review?.attempt || busy) return;
    const request = ++sequence.current;
    setBusy(true);
    setError("");
    try {
      const result = await call<ReviewState>("/api/review/cancel", { id, position, attempt: review.attempt });
      if (request === sequence.current) setReview(result);
    } catch (failure) {
      if (request === sequence.current) setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function chooseFocus(topic: string, skill: string, dismiss: boolean) {
    if (!review?.focus || busy || pending) return;
    const { run, revision } = review.focus;
    const request = ++sequence.current;
    setBusy(true);
    setError("");
    try {
      const response = await call<ReviewState>("/api/review/focus",
        { id, position, run, revision, dismiss, topic, skill });
      if (request === sequence.current) setReview(response);
    } catch (failure) {
      if (request === sequence.current) setError((failure as Error).message);
    } finally {
      if (request === sequence.current) setBusy(false);
    }
  }

  function edit(field: keyof Draft, base: string, text: string) {
    const next = { ...draft };
    if (text === (field === "answer" ? "" : base)) delete next[field];
    else next[field] = { base: field === "answer" ? base : draft[field]?.base ?? base, text };
    setSaved(false);
    updateDraft(next);
  }

  async function submit(action: "save" | "analyze" | "answer" | "retryLocal", text: string, reflection?: string) {
    if (!review || busy || pending) return;
    const request = ++sequence.current;
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      const expected = {
        reflection: review.reflection,
        statement: action === "analyze" || action === "retryLocal" ? review.statement : undefined,
        question: action === "answer" ? review.result?.question : undefined,
        model: action === "analyze" || action === "answer" ? nextModel.name : undefined,
      };
      const response = await call<ReviewState>("/api/review", { id, position, action, text, reflection, expected });
      if (request !== sequence.current) return;
      setReview(response);
      const next = { ...draft };
      if (action === "answer") delete next.answer;
      else delete next.reflection;
      if (action === "analyze" || action === "retryLocal") delete next.statement;
      updateDraft(next);
      setSaved(action === "save");
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!review) return error
    ? <p role="alert">{error} <button type="button" className="button small subtle" onClick={() => void read()}>重试</button></p>
    : <p className="muted" role="status">正在读取复盘记录…</p>;
  const previousDiagnosis = review.previousDiagnosis;
  const result = previousDiagnosis ?? review.result;
  const reflection = draft.reflection?.text ?? review.reflection;
  const statement = draft.statement?.text ?? review.statement;
  const question = review.state === "question" && !review.stale ? review.result?.question : undefined;
  const answer = draft.answer?.base === question ? draft.answer?.text ?? "" : "";
  const changedNote = draft.reflection && draft.reflection.base !== review.reflection && reflection !== review.reflection;
  const changedStatement = draft.statement && draft.statement.base !== review.statement && statement !== review.statement;
  const changedQuestion = draft.answer && !pending && draft.answer.base !== question;
  const conflict = Boolean(changedNote || changedStatement);
  const edited = reflection !== review.reflection || statement !== review.statement;
  const chosen = review.focus?.state === "confirmed"
    ? review.history.find(item => String(item.runId) === review.focus?.run) : undefined;
  const context = review.perception?.practiceContext;
  const canRetryLocally = review.model?.source === "deepseek" &&
    (review.state === "cancelled" || review.state === "cloud_unknown" || review.state === "failed");
  const retryLocal = canRetryLocally && nextModel.source === "local";
  const progress = review.cloudStarted ? "已开始向云端发送" : reviewStates[review.state];
  const canCancel = review.attempt && pending && !review.cloudStarted &&
    (review.state === "queued" || review.model?.source === "deepseek");
  return <div className="review-content">
    {error && <p className="notice" role="alert">{error} <button type="button" disabled={busy}
      className="button small" onClick={() => void read()}>刷新复盘</button></p>}
    {Object.keys(draft).length > 0 && <div className="draft-bar">
      <span role="status">{storageError ? "浏览器无法暂存草稿，请及时保存。" : "草稿已暂存于当前标签页"}</span>
      <button className="button small subtle" disabled={busy} onClick={() => {
        if (window.confirm("放弃本题未提交的草稿，恢复已保存内容？")) updateDraft({});
      }}>放弃草稿</button>
    </div>}
    {conflict && <div className="notice" role="alert">
      <strong>已保存的内容有更新，请核对后再保存。</strong>
      {changedNote && <p className="review-text">最新想法　{review.reflection || "（空）"}</p>}
      {changedStatement && <p className="review-text">最新题面　{review.statement || "（空）"}</p>}
      <button className="button small" disabled={busy || pending} onClick={() => {
        const next = { ...draft };
        if (next.reflection) next.reflection = { ...next.reflection, base: review.reflection };
        if (next.statement) next.statement = { ...next.statement, base: review.statement };
        updateDraft(next);
      }}>继续使用草稿</button>
    </div>}
    {changedQuestion && <p className="notice review-text">上次追问已变化，原回答草稿为「{draft.answer?.text}」。</p>}
    {(previousDiagnosis || review.state === "cloud_unknown") && review.result?.summary &&
      <p className="notice" role="status">{review.result.summary}</p>}
    <p className="muted">新复盘将使用的模型　{modelLabel(nextModel)}</p>
    {review.state !== "idle" && <p className="muted">
      {pending || review.state === "cancelled" ? "本次任务选择的模型" : "本次复盘实际使用的模型"}　{modelLabel(review.model)}
    </p>}
    <form className="review-form" onSubmit={(event) => {
      event.preventDefault();
      void submit(retryLocal ? "retryLocal" : "analyze", statement, reflection);
    }}>
      <label>这道题的想法
        <textarea rows={3} value={reflection} maxLength={2000} disabled={busy || pending}
          placeholder="哪些步骤已经会了？具体卡在哪一步？例如：我能写出二分判定，但不知道什么时候保留 mid。"
          onChange={event => edit("reflection", review.reflection, event.target.value)} />
      </label>
      {(review.perception?.truth.statement === null || draft.statement) && <label>补充题面（可选）
        <textarea rows={2} value={statement} maxLength={4000} disabled={busy || pending}
          onChange={event => edit("statement", review.statement, event.target.value)}
          placeholder="粘贴题目描述、输入、输出或样例" />
      </label>}
      <div className="action-inline">
        <button className="button small primary" disabled={busy || pending || conflict}>
          {pending ? progress : retryLocal ? "改用本地 Qwen 重试" : canRetryLocally ? "用 DeepSeek 重试" : "保存并分析"}</button>
        {canCancel && <button type="button" className="button small" disabled={busy}
          onClick={() => void cancel()}>取消复盘</button>}
        {canRetryLocally && !retryLocal && <button type="button" className="button small" disabled={busy || conflict}
          onClick={() => void submit("retryLocal", statement, reflection)}>改用本地 Qwen 重试</button>}
        <button type="button" className="button small subtle" disabled={busy || pending || changedNote || reflection === review.reflection}
          onClick={() => void submit("save", reflection)}>只保存想法</button>
        {saved && <span className="muted" role="status">已保存</span>}
      </div>
    </form>
    {!pending && result && <div className="review-decision" aria-live="polite">
      <strong>{previousDiagnosis ? "上次诊断" : reviewStates[review.state]}</strong>
      {review.stale && <p className="muted">此结果基于上一次分析时的想法。</p>}
      {result.summary && (previousDiagnosis || review.state !== "cloud_unknown") && <p>{result.summary}</p>}
      {result.practice && <p><strong>补练建议</strong>　{result.practice}</p>}
      {result.skills?.length ? <p>解题技巧　{result.skills.join("、")}</p> : null}
      {result.skillLabel ? <p>模型建议考点　{result.skillLabel}</p> : result.topic && <p>模型建议主题　{topicLabels[result.topic] ?? result.topic}</p>}
      {result.skillReason && <p>模型推测　{result.skillReason}</p>}
      {result.evidence?.length ? <ul>{result.evidence.map(({ submissionId, quote, side, line, source }, index) =>
        <li key={index}>{submissionId ? <a href={`https://codeforces.com/contest/${contest}/submission/${submissionId}`}
          target="_blank" rel="noreferrer">提交 #{submissionId}</a> : <span>{source === "answer" ? "追问回答" : "用户自述"}</span>}
          {side && <span> · {side === "-" ? "改动前" : "改动后"}</span>}
          {line && <span> · 第 {line} 行</span>}
          <code>{quote}</code>
        </li>)}</ul> : null}
    </div>}
    {review.focus && !pending && <>
      <ReviewFocus key={review.focus.run + "/" + review.focus.revision} focus={review.focus}
        previous={context?.previousChoice} assignment={context?.assignment}
        disabled={busy || edited || conflict} onChoose={chooseFocus} />
      {edited && <p className="muted">复盘内容有改动，请先重新分析或放弃草稿，再确认薄弱点。</p>}
      {chosen?.preview && <p className="focus-preview" role="status">
        {chosen.preview.next ? "预计下组优先安排" : "候选变式"}　<a
          href={problemUrl(chosen.preview.contest, chosen.preview.index)} target="_blank" rel="noreferrer">
          {chosen.preview.contest}{chosen.preview.index} {chosen.preview.title}</a> · {chosen.preview.rating} 分
        {chosen.preview.matchedSkill ? " · 同考点" : " · 同主题"}
      </p>}
      {chosen?.preview?.feedback && <PracticeFeedback feedback={chosen.preview.feedback} rating={chosen.preview.rating} />}
      {chosen?.preview === null && <p className="muted" role="status">
        暂无符合当前难度、去重和通过记录要求的变式。{!review.focus.assigned && "可以改选考点或只按主题练习。"}
      </p>}
      {chosen && chosen.schedule !== "ready" && <p className="muted">{scheduleLabels[chosen.schedule]}</p>}
    </>}
    {question && <form className="review-form" onSubmit={(event) => {
      event.preventDefault();
      void submit("answer", answer.trim());
    }}><label>{question}<textarea rows={2} value={answer} maxLength={700} disabled={busy}
      onChange={event => edit("answer", question, event.target.value)} /></label>
      {draft.reflection && <small className="muted">提交回答时使用已保存的想法。如需改写想法，请点击「保存并分析」。</small>}
      <button className="button small" disabled={busy || !answer.trim()}>提交答案并重新分析</button>
    </form>}
    {review.answers?.length ? <details className="review-materials"><summary>已保存的追问与回答</summary>
      {review.answers.map((entry, index) => <div key={index}><strong>{entry.question}</strong>
        {index < (review.answerStart ?? 0) && <small> · 旧想法下的回答，不参与新分析</small>}
        <p className="review-text">{entry.answer}</p></div>)}</details> : null}
    {review.perception && <Materials perception={review.perception} id={id} position={position} />}
    {review.history.length > 0 && <details className="review-materials"><summary>同类卡点与变式</summary>
      {review.history.some((entry) => entry.preview !== undefined) &&
        <p className="muted">开始新一组时，系统会从符合条件的候选中最多安排一道补练题。</p>}
      <ul>{review.history.map((entry, index) => <li key={index}>
        <span>{entry.origin ? "本题补练来源 " : "原题 "}</span>
        <a href={`https://codeforces.com/problemset/problem/${entry.contest}/${encodeURIComponent(entry.index)}`}
          target="_blank" rel="noreferrer">{entry.problem}</a>
        <span> · {topicLabels[entry.topic] ?? entry.topic} · {entry.skillLabel ?? issueNames[entry.issueKey] ?? entry.issueKey}</span>
        <span> · {choiceLabels[entry.choiceSource]}
          {entry.choiceSource !== "manual" && entry.model && ` · ${modelLabel(entry.model)}`}</span>
        {entry.variantContest && entry.variantIndex && <>
          <span> · 补练题 </span>
          <a href={`https://codeforces.com/problemset/problem/${entry.variantContest}/${encodeURIComponent(entry.variantIndex)}`} target="_blank" rel="noreferrer">
            {entry.variantContest}{entry.variantIndex}{entry.variantTitle && " " + entry.variantTitle}
          </a>
          <span> · {entry.variantSkillLabel ? "同考点" : "同主题"}</span>
        </>}
        {entry.preview && <>
          <span> · {entry.preview.next ? "预计下组优先安排" : "候选变式"} </span>
          <a href={`https://codeforces.com/problemset/problem/${entry.preview.contest}/${encodeURIComponent(entry.preview.index)}`} target="_blank" rel="noreferrer">
            {entry.preview.contest}{entry.preview.index} {entry.preview.title}
          </a>
          <span> · {entry.preview.rating} · {entry.preview.matchedSkill ? "同考点" : "同主题"}</span>
        </>}
        {entry.variantStatus !== "unassigned" && <span> · {variantStatus[entry.variantStatus]}</span>}
        {entry.preview === null && <span> · 暂无符合条件的补练题</span>}
        {entry.skillLabel && entry.schedule !== "inactive" && entry.schedule !== "superseded" &&
          <span> · 本轮同考点已通过 {entry.roundAccepted} 道（目标 2 道）</span>}
        {entry.acceptedVariants > entry.roundAccepted && <span> · 历史累计通过 {entry.acceptedVariants} 道</span>}
        {(entry.schedule !== "ready" || entry.preview) && <span> · {scheduleLabels[entry.schedule]}</span>}
        {entry.schedule === "spacing" && entry.reviewAfter && <p className="muted">
          在之后的新练习组中通过一道题，或等到北京时间 {submissionDate.format(entry.reviewAfter * 1000)}，再安排下一道变式。
        </p>}
        {entry.schedule === "reassess" && <p className="muted">
          先回看最近两道补练的思路。补过其中一道并同步提交，或补充想法后重新诊断，系统会重新判断下一步。
        </p>}
        {entry.preview?.feedback && <PracticeFeedback feedback={entry.preview.feedback} rating={entry.preview.rating} />}
        {entry.preview?.commonMistake && <p className="muted">易错点　{entry.preview.commonMistake}</p>}
      </li>)}</ul>
    </details>}
  </div>;
}

export type ReviewBack = { label: string; action: () => void };

export function Review({ draftKey, back, ...props }: ReviewProps & { draftKey: string; back?: ReviewBack }) {
  const locate = Boolean(back);
  const panel = useRef<HTMLDetailsElement>(null);
  const [draft, setDraft] = useState(() => readDraft(draftKey));
  const [storageError, setStorageError] = useState(false);
  const [loaded, setLoaded] = useState(locate);
  const [expanded, setExpanded] = useState(locate);
  useEffect(() => {
    if (!locate || !panel.current) return;
    panel.current.open = true;
    panel.current.querySelector("summary")?.focus({ preventScroll: true });
    panel.current.scrollIntoView({ block: "start" });
  }, [locate]);

  function updateDraft(next: Draft) {
    setDraft(next);
    try {
      if (Object.keys(next).length) sessionStorage.setItem(draftKey, JSON.stringify(next));
      else sessionStorage.removeItem(draftKey);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }

  return <div className="review-wrapper">
    {back && <button className="review-back" onClick={back.action}>{back.label}</button>}
    <details className="review" ref={panel} onToggle={event => {
      setExpanded(event.currentTarget.open);
      if (event.currentTarget.open) setLoaded(true);
    }}>
      <summary>做题复盘{Object.keys(draft).length > 0 && <span className="pill">有草稿</span>}</summary>
      {loaded && <ReviewContent {...props} expanded={expanded} draft={draft} updateDraft={updateDraft} storageError={storageError}/>}
    </details>
  </div>;
}

export function SourceAuthorization({ configured, onAuthorize }: {
  configured: boolean;
  onAuthorize: (key: string, secret: string) => Promise<boolean>;
}) {
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      if (await onAuthorize(key.trim(), secret.trim())) { setKey(""); setSecret(""); }
    } finally {
      setBusy(false);
    }
  }
  return <section className="panel sync-panel">
    <h2>提交源码</h2>
    <details className="review-materials">
      <summary>{configured ? "更新源码授权" : "授权同步自己的源码"}</summary>
      <p>在 <a href="https://codeforces.com/settings/api" target="_blank" rel="noreferrer">Codeforces API 设置</a> 生成当前账号的密钥。授权后会补同步历史提交。</p>
      <form className="review-form" onSubmit={(event) => void submit(event)} autoComplete="off">
        <label>API Key <input type="password" autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} required /></label>
        <label>API Secret <input type="password" autoComplete="new-password" value={secret} onChange={(event) => setSecret(event.target.value)} required /></label>
        <button className="button small" disabled={busy || !key.trim() || !secret.trim()}>保存授权并同步</button>
      </form>
    </details>
  </section>;
}

export type ReviewModel = "local" | "deepseek";
export type ModelSelection = { source: ReviewModel; name: string };

function modelLabel(model?: ModelSelection | null) {
  if (!model) return "未记录";
  if (model.source === "deepseek") return "云端 DeepSeek（" + model.name + "）";
  return model.name === "qwen-feedback" ? "本地 Qwen3.5-4B" : "本地 Qwen（" + model.name + "）";
}

export function ModelSettings({ model, busy, onBind, onUnbind }: {
  model: ModelSelection;
  busy: boolean;
  onBind: (key: string) => Promise<boolean>;
  onUnbind: () => Promise<boolean>;
}) {
  const [key, setKey] = useState("");
  const cloud = model.source === "deepseek";

  async function bind(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await onBind(key.trim())) setKey("");
  }

  return <section className="panel sync-panel">
    <h2>AI 模型</h2>
    <p role="status">提示、题解和复盘将使用　{modelLabel(model)}</p>
    <details className="review-materials">
      <summary>{cloud ? "管理 DeepSeek API Key" : "绑定 DeepSeek API Key"}</summary>
      <p>绑定后，提示、题解和复盘都会消耗 DeepSeek API 额度。题卡提示和题解只发送题面材料。复盘还会发送笔记、追问答案、首次提交的完整源码和后续提交到首次 AC 的改动。解绑或更新 Key 会取消所有尚未发送的云端任务。</p>
      <form className="review-form" onSubmit={(event) => void bind(event)} autoComplete="off">
        <label>DeepSeek API Key <input type="password" autoComplete="new-password" value={key}
          onChange={(event) => setKey(event.target.value)} maxLength={256} disabled={busy} required /></label>
        <div className="action-inline">
          <button className="button small" disabled={busy || !key.trim()}>
            {cloud ? "更新 Key" : "绑定并启用云端"}</button>
          {cloud && <button type="button" className="button small subtle" disabled={busy}
            onClick={async () => { if (await onUnbind()) setKey(""); }}>解绑并切回本地</button>}
        </div>
      </form>
    </details>
  </section>;
}
