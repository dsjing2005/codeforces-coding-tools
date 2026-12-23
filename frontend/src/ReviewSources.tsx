import { memo, useEffect, useRef, useState } from "react";
import { useSnapshot } from "./api";
import type { Evidence, Material, ReviewLocation } from "./reviewState";

type Submissions = Material["truth"]["submissions"];
type SourceProps = ReviewLocation & { submissions: Submissions; evidence?: Evidence[] };

function revealLine(viewer: HTMLPreElement | null, line: number) {
  const row = viewer?.querySelector<HTMLElement>(`[data-line="${line}"]`);
  if (viewer && row) viewer.scrollTop = Math.max(0, row.offsetTop - viewer.clientHeight / 3);
}

export function SourceCode({ source, highlighted }: { source: string; highlighted: Set<number> }) {
  const viewer = useRef<HTMLPreElement>(null);
  const lines = source.split(/\r?\n/);
  const citations = [...highlighted].filter(n => Number.isInteger(n) && n >= 1 && n <= lines.length).sort((a,b) => a-b);
  const first = citations[0];
  useEffect(() => {
    if (first) revealLine(viewer.current, first);
  }, [source, first]);
  return <>
    {citations.length > 0 && <div className="action-inline">定位引用
      {citations.map(n => <button type="button" key={n} className="button small subtle"
        onClick={() => revealLine(viewer.current, n)}>第 {n} 行</button>)}
    </div>}
    <pre ref={viewer} className="review-source"><code>{lines.map((line, index) =>
      <span key={index} data-line={index + 1} className={highlighted.has(index + 1) ? "cited-line" : undefined}>
        {line}{index + 1 < lines.length && "\n"}
      </span>)}</code></pre>
  </>;
}

function Source({ id, position, submission, label, evidence }: ReviewLocation & {
  submission: string; label: string; evidence?: Evidence[];
}) {
  const [requested, setRequested] = useState(false);
  const params = new URLSearchParams({ id, position: String(position), submission });
  const { data, error, retry } = useSnapshot<{ source: string }>(requested ? "/api/review/source?" + params : null, "");
  const highlighted = new Set(evidence?.flatMap(entry =>
    entry.submissionId === submission && entry.line ? [entry.line] : []));
  return <details onToggle={event => { if (event.currentTarget.open) setRequested(true); }}>
    <summary>{label} #{submission} 的源码{highlighted.size > 0 && " · 已标出引用行"}</summary>
    {requested && !error && !data && <p role="status">正在读取完整源码…</p>}
    {error && <p role="alert">{error} <button type="button" className="button small subtle"
      onClick={retry}>重试</button></p>}
    {data && <SourceCode source={data.source} highlighted={highlighted} />}
  </details>;
}

export const ReviewSources = memo(function ReviewSources({ id, position, submissions, evidence }: SourceProps) {
  const first = submissions.timeline[0];
  const accepted = submissions.timeline.find(entry => entry.verdict === "OK");
  const snapshot = submissions.sourceSnapshot;
  const props = { id, position, evidence };
  return <>
    {first?.hasSource && first !== accepted &&
      <Source key={first.id} {...props} submission={first.id} label="首次提交" />}
    {accepted?.hasSource && <Source key={accepted.id} {...props} submission={accepted.id}
      label={first === accepted ? "首交通过版本" : "通过版本"} />}
    {snapshot && !first?.hasSource && <details>
      <summary>提交 #{snapshot.submissionId} 的源码节选</summary>
      <pre>{snapshot.citations.map(({ line, quote }) => line + "  " + quote).join("\n")}</pre>
    </details>}
  </>;
});
