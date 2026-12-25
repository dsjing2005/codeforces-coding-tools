import { memo } from "react";
import { problemUrl } from "./api";
import { ReviewSources } from "./ReviewSources";
import { modelLabel, type ModelSelection } from "./model";
import { PracticeFeedback, VariantAdvice } from "./PracticeFeedback";
import { choiceLabels, targetLabel, scheduleLabels } from "./diagnosis";
import { hasTimeline, type ReviewLocation, type Material, type Related, type Evidence } from "./reviewState";
import { topicLabels } from "./topics";
import { statementOrigin } from "./statementInfo";
import { submissionScope } from "./followUpData";

const issueNames: Record<string, string> = {
  boundary_update: "区间边界更新", initialization: "初始化", state_transition: "状态转移",
  invariant: "不变量", complexity: "复杂度", implementation: "实现细节", other: "其他卡点",
};
const variantStatus: Record<Related["variantStatus"], string> = {
  unassigned: "待安排补练", assigned: "已安排补练", attempted: "补练已提交", accepted: "补练已 AC",
  skipped: "补练已跳过", blocked: "补练多次未通过", judging: "补练等待判题",
};
const submissionDate = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "medium" });

export const Materials = memo(function Materials({ perception, id, position, model, previous, evidence }: ReviewLocation & {
  perception: Material; model?: ModelSelection | null; previous: boolean; evidence?: Evidence[];
}) {
  const { truth, userReport, missing } = perception;
  if (!truth || !userReport) return <p className="muted">历史分析材料不完整，无法还原当时的复盘输入。</p>;
  const { assignment, previousChoice } = perception.practiceContext ?? {};
  const { statement, submissions } = truth;
  const timelineAvailable = hasTimeline(submissions?.timeline, submissions?.total);
  const diffs = Array.isArray(submissions?.adjacentDiffs) ? submissions.adjacentDiffs : [];
  const statementLabel = statement?.source ? statementOrigin(statement.source) :
    perception.statementInfo?.state === "cached" ? "官方题面缓存" : "官方题面";
  const clipped = statement?.truncatedFields;
  return <details className="review-materials">
    <summary>{previous ? "上次分析材料" : "分析材料"}{model && " · " + modelLabel(model)}</summary>
    <p><strong>题面来源</strong>　{statement
      ? statementLabel
      : userReport.knownStatement ? "手动补充" : "未提供题面"}
      {statement && userReport.knownStatement && "和手动补充"}</p>
    {perception.statementInfo?.message && <p className="muted">{perception.statementInfo.message}</p>}
    {assignment && <p><strong>分析时的补练目标</strong>　{targetLabel(assignment)} · {choiceLabels[assignment.source]}
      {assignment.origin && ` · 原题 ${assignment.origin}`} · {assignment.rating} 分 · {variantStatus[assignment.outcome]}
      {assignment.attempts > 0 && ` · 有效提交 ${assignment.attempts} 次`}
      {assignment.pending ? ` · ${assignment.pending} 次待判` : ""}</p>}
    {assignment?.originPractice && <p>原题复盘建议　{assignment.originPractice}</p>}
    {assignment?.task && <p>本题检查任务　{assignment.task}</p>}
    {assignment?.assignedAt != null && <p className="muted">
      本次补练从北京时间 {submissionDate.format(assignment.assignedAt * 1000)} 布置后开始统计。
      {assignment.reassignedAt != null && `该题已于 ${submissionDate.format(assignment.reassignedAt * 1000)} 再次布置，之后的提交单独统计。`}
    </p>}
    {previousChoice && <p><strong>上次复盘的补练方向</strong>　{targetLabel(previousChoice)} · {choiceLabels[previousChoice.source]}</p>}
    {timelineAvailable ? <p><strong>提交事实</strong>　{submissions.total} 次提交，{submissions.withSource} 份原始源码，
      {diffs.length} 段相邻改动</p> : <p className="muted">历史提交时间线不完整，无法核对首次提交和首次 AC。</p>}
    {Array.isArray(truth.tags) && truth.tags.length > 0 && <p>题目标签　{truth.tags.join("、")}</p>}
    {statement && <details>
      <summary>{statementLabel}{statement.truncated ? "（节选）" : ""}</summary>
      {statement.truncated && !clipped && !statement.omittedExamples &&
        <p className="muted">这份历史记录未标明省略位置，题面或样例可能不完整。</p>}
      <p className="review-text">{clipped?.includes("description") && <strong>题目描述（节选）　</strong>}{statement.description}</p>
      <p className="review-text"><strong>输入{clipped?.includes("input") && "（节选）"}</strong>　{statement.input}</p>
      <p className="review-text"><strong>输出{clipped?.includes("output") && "（节选）"}</strong>　{statement.output}</p>
      {!!statement.omittedExamples && <p className="muted">此次复盘省略了 {statement.omittedExamples} 组样例，仅展示发送给模型的完整样例。</p>}
      {Array.isArray(statement.examples) && statement.examples.map((example, index) => <div key={index}>
        <strong>样例 {example.sampleNumber ?? index + 1}</strong>
        <p>输入</p><pre>{example.input}</pre>
        <p>输出</p><pre>{example.output}</pre>
      </div>)}
      {statement.note && <p className="review-text"><strong>备注{clipped?.includes("note") && "（节选）"}</strong>　{statement.note}</p>}
      <p><a href={statement.url} target="_blank" rel="noreferrer">查看 Codeforces 原题</a></p>
    </details>}
    {timelineAvailable && <ul className="review-timeline">{submissions.timeline.map(entry => {
      const dated = Number.isFinite(entry.time) && Number.isFinite(new Date(entry.time * 1000).getTime());
      const scope = dated ? submissionScope(entry.time, assignment) : "";
      return <li key={entry.id}>
        #{entry.id} · {dated ? submissionDate.format(entry.time * 1000) : "时间未知"} · {entry.verdict ?? "判定中"}
        {entry.hasSource ? " · 有源码" : ""}{scope && " · " + scope}
      </li>;
    })}</ul>}
    {diffs.map((item) => <details key={item.after}>
      <summary>#{item.before} 到 #{item.after} 的相邻改动{item.truncated ? "（节选）" : ""}</summary>
      <pre>{item.diff}</pre>
    </details>)}
    {timelineAvailable && <ReviewSources id={id} position={position} submissions={submissions} evidence={evidence} />}
    {userReport.reflection && <p className="review-text"><strong>用户自述</strong>　{userReport.reflection}</p>}
    {userReport.answers?.map((entry, index) => <div key={index}>
      <strong>分析采用的追问 {index + 1}</strong>　{entry.question}
      <p className="review-text">{entry.answer}</p>
    </div>)}
    {userReport.knownStatement && <p className="review-text"><strong>补充题面</strong>　{userReport.knownStatement}</p>}
    {Array.isArray(missing) && missing.length > 0 && <p><strong>缺失信息</strong>　{missing.join("、")}</p>}
  </details>;
});

const previewIssues = {
  claimed: "符合条件的题已优先留给其他补练，开始新组时会重新匹配。",
  smallPool: "当前可用题目不足 4 道，暂时无法组成新练习组。",
};

export function PracticePreview({ entry }: { entry: Related }) {
  const { preview, previewIssue } = entry;
  if (preview === undefined) return null;
  if (preview === null) return <p className="muted" role="status">
    {(previewIssue && previewIssues[previewIssue]) ?? "当前没有符合难度和去重条件的变式，开始新组时会再次检查。"}
  </p>;
  return <>
    <p className="focus-preview" role="status">
      {preview.next ? "预计下组优先安排" : "候选变式"}　<a
        href={problemUrl(preview.contest, preview.index)} target="_blank" rel="noreferrer">
        {preview.contest}{preview.index} {preview.title}</a> · {preview.rating} 分
      {preview.matchedSkill ? " · 同考点" : " · 同主题"}
    </p>
    {preview.variant && <VariantAdvice variant={preview.variant} />}
    {preview.feedback && <PracticeFeedback feedback={preview.feedback} rating={preview.rating} />}
    {preview.commonMistake && <p className="muted">易错点　{preview.commonMistake}</p>}
  </>;
}

export const ReviewHistory = memo(function ReviewHistory({ history }: { history: Related[] }) {
  if (!history.length) return null;
  return <details className="review-materials"><summary>同类卡点与变式</summary>
      {history.some((entry) => entry.preview !== undefined) &&
        <p className="muted">开始新一组时，系统会从符合条件的候选中最多安排一道补练题。</p>}
      <ul>{history.map(entry => <li key={entry.runId}>
        <span>{entry.origin ? "本题补练来源 " : "原题 "}</span>
        <a href={problemUrl(entry.contest, entry.index)}
          target="_blank" rel="noreferrer">{entry.problem}</a>
        <span> · {topicLabels[entry.topic] ?? entry.topic} · {entry.skillLabel ?? issueNames[entry.issueKey] ?? entry.issueKey}</span>
        <span> · {choiceLabels[entry.choiceSource]}
          {entry.choiceSource !== "manual" && entry.model && ` · ${modelLabel(entry.model)}`}</span>
        {entry.variantContest && entry.variantIndex && <>
          <span> · 补练题 </span>
          <a href={problemUrl(entry.variantContest, entry.variantIndex)} target="_blank" rel="noreferrer">
            {entry.variantContest}{entry.variantIndex}{entry.variantTitle && " " + entry.variantTitle}
          </a>
          <span> · {entry.variantSkillLabel ? "同考点" : "同主题"}</span>
        </>}
        {entry.variantStatus !== "unassigned" && <span> · {variantStatus[entry.variantStatus]}</span>}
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
        <PracticePreview entry={entry} />
      </li>)}</ul>
    </details>;
});
