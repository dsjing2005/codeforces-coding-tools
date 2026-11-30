import { useCallback, useEffect, useState, type FormEvent } from "react";
import { call } from "./api";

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
  session: string; position: number; variantStatus: "unassigned" | "assigned" | "attempted" | "accepted";
  variantContest: number | null; variantIndex: string | null;
  variantTitle: string | null;
  skillLabel: string | null; variantSkillLabel: string | null;
  preview?: { contest: number; index: string; title: string; rating: number; matchedSkill: boolean;
    commonMistake?: string | null;
  } | null;
};
type ReviewState = {
  state: "idle" | "queued" | "running" | "diagnosis" | "question" | "insufficient" | "failed";
  reflection: string;
  statement: string;
  stale?: boolean;
  result?: Decision | null;
  perception?: Material | null;
  answers?: { question: string; answer: string }[];
  history: Related[];
};

const states: Record<ReviewState["state"], string> = {
  idle: "", queued: "待分析", running: "正在比较提交", diagnosis: "诊断",
  question: "需要补充", insufficient: "证据不足", failed: "分析未完成",
};
const issueNames: Record<string, string> = {
  boundary_update: "区间边界更新", initialization: "初始化", state_transition: "状态转移",
  invariant: "不变量", complexity: "复杂度", implementation: "实现细节", other: "其他卡点",
};
const variantStatus: Record<Related["variantStatus"], string> = {
  unassigned: "待安排补练", assigned: "已安排补练", attempted: "补练已提交", accepted: "补练已 AC",
};
const submissionDate = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short" });

function Materials({ perception }: { perception: Material }) {
  const { truth, userReport, missing } = perception;
  const { statement, submissions } = truth;
  return <details className="review-materials">
    <summary>分析材料</summary>
    <p><strong>提交事实</strong>　{submissions.total} 次提交，{submissions.withSource} 份原始源码</p>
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
    {submissions.sourceSnapshot && <details>
      <summary>{submissions.sourceSnapshot.verdict === "OK" ? "通过版本" : "提交"}
        {" #" + submissions.sourceSnapshot.submissionId + " 的源码"}
        {submissions.sourceSnapshot.truncated ? "（节选）" : ""}
      </summary>
      <pre>{submissions.sourceSnapshot.citations.map(({ line, quote }) => line + "  " + quote).join("\n")}</pre>
    </details>}
    {userReport.reflection && <p className="review-text"><strong>用户自述</strong>　{userReport.reflection}</p>}
    {userReport.knownStatement && <p className="review-text"><strong>已知题意</strong>　{userReport.knownStatement}</p>}
    {missing.length > 0 && <p><strong>缺失信息</strong>　{missing.join("、")}</p>}
  </details>;
}

function ReviewContent({ id, position, contest }: { id: string; position: number; contest: number }) {
  const [review, setReview] = useState<ReviewState | null>(null);
  const [reflectionDraft, setReflection] = useState<string | null>(null);
  const [statementDraft, setStatement] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const pending = review?.state === "queued" || review?.state === "running";
  const read = useCallback(async () => {
    try {
      const state = await call<ReviewState>(`/api/review?id=${encodeURIComponent(id)}&position=${position}`);
      setReview(state);
      setError("");
    } catch (failure) {
      setError((failure as Error).message);
    }
  }, [id, position]);
  useEffect(() => { void read(); }, [read]);
  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(() => void read(), 2300);
    return () => window.clearInterval(timer);
  }, [pending, read]);
  async function submit(action: "save" | "analyze" | "answer", text: string, reflection?: string) {
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      setReview(await call<ReviewState>("/api/review", { id, position, action, text, reflection }));
      if (action === "answer") setAnswer("");
      if (action === "analyze") setStatement(null);
      if (action !== "answer") setReflection(null);
      if (action === "save") setSaved(true);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!review) return <p className="muted" role="status">{error || "正在读取复盘记录…"}</p>;
  const result = review.result;
  const reflection = reflectionDraft ?? review.reflection;
  const statement = statementDraft ?? review.statement;
  return <div className="review-content">
    {error && <p className="notice" role="alert">{error}</p>}
    <form className="review-form" onSubmit={(event) => {
      event.preventDefault();
      void submit("analyze", statement, reflection);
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
          {pending ? states[review.state] : "保存并分析"}</button>
        <button type="button" className="button small subtle" disabled={busy || pending || reflection === review.reflection}
          onClick={() => void submit("save", reflection)}>只保存想法</button>
        {saved && <span className="muted" role="status">已保存</span>}
      </div>
    </form>
    {!pending && result && <div className="review-decision" aria-live="polite">
      <strong>{states[review.state]}</strong>
      {review.stale && <p className="muted">此结果基于上一次分析时的想法。</p>}
      {result.summary && <p>{result.summary}</p>}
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
    }}><label>{result.question}<textarea rows={2} value={answer} maxLength={700}
      onChange={(event) => setAnswer(event.target.value)} /></label>
      <button className="button small" disabled={busy || !answer.trim()}>提交答案并重新分析</button>
    </form>}
    {review.answers?.length ? <details className="review-materials"><summary>已保存的追问与回答</summary>
      {review.answers.map((entry, index) => <div key={index}><strong>{entry.question}</strong>
        <p className="review-text">{entry.answer}</p></div>)}</details> : null}
    {review.perception && <Materials perception={review.perception} />}
    {review.history.length > 0 && <details className="review-materials"><summary>同类卡点与变式</summary>
      {review.history.some((entry) => entry.variantStatus === "unassigned") &&
        <p className="muted">开始新一组时，系统会从符合条件的候选中最多安排一道补练题。</p>}
      <ul>{review.history.map((entry, index) => <li key={index}>
        <span>原题 </span>
        <a href={`https://codeforces.com/problemset/problem/${entry.contest}/${encodeURIComponent(entry.index)}`}
          target="_blank" rel="noreferrer">{entry.problem}</a>
        <span> · {entry.topic} · {entry.skillLabel ?? issueNames[entry.issueKey] ?? entry.issueKey}</span>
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
        <span> · {entry.preview === null ? "暂无符合条件的补练题" : variantStatus[entry.variantStatus]}</span>
        {entry.preview?.commonMistake && <p className="muted">易错点　{entry.preview.commonMistake}</p>}
      </li>)}</ul>
    </details>}
  </div>;
}

export function Review({ id, position, contest }: { id: string; position: number; contest: number }) {
  const [open, setOpen] = useState(false);
  return <details className="review" onToggle={(event) => { if (event.currentTarget.open) setOpen(true); }}>
    <summary>做题复盘</summary>
    {open && <ReviewContent id={id} position={position} contest={contest} />}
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
