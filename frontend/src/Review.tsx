import { useCallback, useEffect, useState, type FormEvent } from "react";
import { call, usePolling } from "./api";

type Evidence = { submissionId?: string; quote: string; side?: "-" | "+"; line?: number; source?: "reflection" | "answer" };
type Decision = {
  summary?: string; practice?: string; question?: string; topic?: string;
  skillLabel?: string; skillReason?: string; skills?: string[]; evidence?: Evidence[];
};
type Material = {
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
  topic: string; issueKey: string; problem: string; contest: number; index: string;
  session: string; position: number;
  variantStatus: "unassigned" | "assigned" | "attempted" | "accepted" | "skipped" | "blocked";
  acceptedVariants: number; lowerPriority?: boolean;
  variantContest: number | null; variantIndex: string | null;
  variantTitle: string | null;
  skillLabel: string | null; variantSkillLabel: string | null;
  model?: ModelSelection | null;
  preview?: { contest: number; index: string; title: string; rating: number; matchedSkill: boolean;
    commonMistake?: string | null;
  } | null;
};
type ReviewState = {
  state: "idle" | "queued" | "running" | "diagnosis" | "question" | "insufficient" | "failed" | "cancelled" | "cloud_unknown";
  model?: ModelSelection | null;
  cloudStarted?: boolean;
  reflection: string;
  statement: string;
  stale?: boolean;
  result?: Decision | null;
  previousDiagnosis?: Decision | null;
  perception?: Material | null;
  answers?: { question: string; answer: string }[];
  history: Related[];
};

const states: Record<ReviewState["state"], string> = {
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
  skipped: "补练已跳过", blocked: "补练多次未通过",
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
  const { statement, submissions } = truth;
  const snapshot = submissions.sourceSnapshot;
  const acceptedId = snapshot?.verdict === "OK" ? snapshot.submissionId :
    submissions.timeline.find((entry) => entry.verdict === "OK" && entry.hasSource)?.id;
  return <details className="review-materials">
    <summary>分析材料</summary>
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

type ReviewProps = ReviewLocation & { contest: number; nextModel: ModelSelection };

function ReviewContent({ id, position, contest, nextModel }: ReviewProps) {
  const [review, setReview] = useState<ReviewState | null>(null);
  const [reflectionDraft, setReflection] = useState<string | null>(null);
  const [statementDraft, setStatement] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const pending = review?.state === "queued" || review?.state === "running";
  const read = useCallback(async () => {
    setError("");
    try {
      const state = await call<ReviewState>(`/api/review?id=${encodeURIComponent(id)}&position=${position}`);
      setReview(state);
      setError("");
    } catch (failure) {
      setError((failure as Error).message);
    }
  }, [id, position]);
  useEffect(() => { void read(); }, [read]);
  usePolling(read, 2300, pending, false);
  async function submit(action: "save" | "analyze" | "answer" | "retryLocal", text: string, reflection?: string) {
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      setReview(await call<ReviewState>("/api/review", { id, position, action, text, reflection }));
      if (action === "answer") setAnswer("");
      if (action === "analyze" || action === "retryLocal") setStatement(null);
      if (action !== "answer") setReflection(null);
      if (action === "save") setSaved(true);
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
  const reflection = reflectionDraft ?? review.reflection;
  const statement = statementDraft ?? review.statement;
  const canRetryLocally = review.model?.source === "deepseek" &&
    (review.state === "cancelled" || review.state === "cloud_unknown" || review.state === "failed");
  const retryLocal = canRetryLocally && nextModel.source === "local";
  const progress = review.cloudStarted ? "已开始向云端发送" : states[review.state];
  return <div className="review-content">
    {error && <p className="notice" role="alert">{error}</p>}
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
          placeholder="你是怎么想的？哪一步卡住了？" onChange={(event) => {
            setReflection(event.target.value);
            setSaved(false);
          }} />
      </label>
      {review.perception?.truth.statement === null && <label>自动获取题面失败，可手动粘贴（可选）
        <textarea rows={2} value={statement} maxLength={4000} disabled={busy || pending}
          onChange={(event) => setStatement(event.target.value)}
          placeholder="粘贴题目描述、输入、输出或样例" />
      </label>}
      <div className="action-inline">
        <button className="button small primary" disabled={busy || pending}>
          {pending ? progress : retryLocal ? "改用本地 Qwen 重试" : canRetryLocally ? "用 DeepSeek 重试" : "保存并分析"}</button>
        {canRetryLocally && !retryLocal && <button type="button" className="button small" disabled={busy}
          onClick={() => void submit("retryLocal", statement, reflection)}>改用本地 Qwen 重试</button>}
        <button type="button" className="button small subtle" disabled={busy || pending || reflection === review.reflection}
          onClick={() => void submit("save", reflection)}>只保存想法</button>
        {saved && <span className="muted" role="status">已保存</span>}
      </div>
    </form>
    {!pending && result && <div className="review-decision" aria-live="polite">
      <strong>{previousDiagnosis ? "上次诊断" : states[review.state]}</strong>
      {review.stale && <p className="muted">此结果基于上一次分析时的想法。</p>}
      {result.summary && (previousDiagnosis || review.state !== "cloud_unknown") && <p>{result.summary}</p>}
      {result.practice && <p><strong>补练建议</strong>　{result.practice}</p>}
      {result.skills?.length ? <p>解题技巧　{result.skills.join("、")}</p> : null}
      {result.skillLabel ? <p>建议补练考点　{result.skillLabel}</p> : result.topic && <p>建议补练主题　{result.topic}</p>}
      {result.skillReason && <p>模型判定依据　{result.skillReason}</p>}
      {result.evidence?.length ? <ul>{result.evidence.map(({ submissionId, quote, side, line, source }, index) =>
        <li key={index}>{submissionId ? <a href={`https://codeforces.com/contest/${contest}/submission/${submissionId}`}
          target="_blank" rel="noreferrer">提交 #{submissionId}</a> : <span>{source === "answer" ? "追问回答" : "用户自述"}</span>}
          {side && <span> · {side === "-" ? "改动前" : "改动后"}</span>}
          {line && <span> · 第 {line} 行</span>}
          <code>{quote}</code>
        </li>)}</ul> : null}
    </div>}
    {review.state === "question" && result?.question && <form className="review-form" onSubmit={(event) => {
      event.preventDefault();
      void submit("answer", answer.trim());
    }}><label>{result.question}<textarea rows={2} value={answer} maxLength={700} disabled={busy}
      onChange={(event) => setAnswer(event.target.value)} /></label>
      <button className="button small" disabled={busy || !answer.trim()}>提交答案并重新分析</button>
    </form>}
    {review.answers?.length ? <details className="review-materials"><summary>已保存的追问与回答</summary>
      {review.answers.map((entry, index) => <div key={index}><strong>{entry.question}</strong>
        <p className="review-text">{entry.answer}</p></div>)}</details> : null}
    {review.perception && <Materials perception={review.perception} id={id} position={position} />}
    {review.history.length > 0 && <details className="review-materials"><summary>同类卡点与变式</summary>
      {review.history.some((entry) => entry.preview !== undefined) &&
        <p className="muted">开始新一组时，系统会从符合条件的候选中最多安排一道补练题。</p>}
      <ul>{review.history.map((entry, index) => <li key={index}>
        <span>原题 </span>
        <a href={`https://codeforces.com/problemset/problem/${entry.contest}/${encodeURIComponent(entry.index)}`}
          target="_blank" rel="noreferrer">{entry.problem}</a>
        <span> · {entry.topic} · {entry.skillLabel ?? issueNames[entry.issueKey] ?? entry.issueKey}</span>
        <span> · 诊断模型 {modelLabel(entry.model)}</span>
        {entry.variantContest && entry.variantIndex && <>
          <span> · 补练题 </span>
          <a href={`https://codeforces.com/problemset/problem/${entry.variantContest}/${encodeURIComponent(entry.variantIndex)}`} target="_blank" rel="noreferrer">
            {entry.variantContest}{entry.variantIndex}{entry.variantTitle && " " + entry.variantTitle}
          </a>
          <span> · {entry.variantSkillLabel ? "同考点" : "同主题"}</span>
        </>}
        {entry.preview && <>
          <span> · 候选变式 </span>
          <a href={`https://codeforces.com/problemset/problem/${entry.preview.contest}/${encodeURIComponent(entry.preview.index)}`} target="_blank" rel="noreferrer">
            {entry.preview.contest}{entry.preview.index} {entry.preview.title}
          </a>
          <span> · {entry.preview.rating} · {entry.preview.matchedSkill ? "同考点" : "同主题"}</span>
        </>}
        {(entry.preview !== null || entry.variantStatus !== "unassigned") &&
          <span> · {variantStatus[entry.variantStatus]}</span>}
        {entry.preview === null && <span> · 暂无符合条件的补练题</span>}
        {entry.acceptedVariants > 0 && <span> · 同考点已通过 {entry.acceptedVariants} 道</span>}
        {entry.lowerPriority && <span> · 补练优先级已降低</span>}
        {entry.preview?.commonMistake && <p className="muted">易错点　{entry.preview.commonMistake}</p>}
      </li>)}</ul>
    </details>}
  </div>;
}

export function Review(props: ReviewProps) {
  const [open, setOpen] = useState(false);
  return <details className="review" onToggle={(event) => { if (event.currentTarget.open) setOpen(true); }}>
    <summary>做题复盘</summary>
    {open && <ReviewContent {...props} />}
  </details>;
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
      <p>绑定后，提示、题解和复盘都会消耗 DeepSeek API 额度。题卡提示和题解只发送题面材料。复盘还会发送笔记、追问答案、首次提交的完整源码和后续提交到首次 AC 的改动。解绑会取消尚未发送的云端任务，更新 Key 会取消尚未发送的提示和题解。</p>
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
