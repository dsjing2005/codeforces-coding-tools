import { useEffect, useState } from "react";

const mirrorNames = { luogu: "洛谷", cfdb: "cfdb 快照" };
export type StatementMirror = keyof typeof mirrorNames;

export function statementOrigin(source?: string | null) {
  if (source === "cfdb") return "cfdb 英文题面快照";
  if (source === "luogu") return "洛谷转载英文题面";
  return source === "manual" ? "手动题面" : "官方题面";
}

export type StatementInfo = {
  state: "unchecked" | "cached" | "fetched" | "unavailable" | "fallback";
  source?: StatementMirror; mirrors?: StatementMirror[];
  code?: string; message?: string; retryAt?: number;
  missingImage?: boolean; incomplete?: boolean;
};

export function statementGaps(info?: StatementInfo) {
  return [info?.missingImage && "未读取图片内容", info?.incomplete && "样例提取不完整"].filter(Boolean).join("，");
}

export function StatementStatus({ info, busy, onCheck }: {
  info: StatementInfo; busy: boolean; onCheck: () => Promise<void>;
}) {
  const [checking, setChecking] = useState(false);
  const [now, setNow] = useState(Date.now);
  const readyAt = (info.retryAt ?? 0) * 1000;
  const waiting = readyAt > now;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(100, readyAt - Date.now() + 100));
    return () => window.clearTimeout(timer);
  }, [readyAt, waiting, now]);
  const gaps = statementGaps(info);
  if (gaps) return <p role="status" className="notice">官方题面文字已缓存，但{gaps}。可在下方补充图中条件或样例。</p>;
  if (info.state === "cached" || info.state === "fetched")
    return <p className="statement-ready">官方题面已缓存，下次分析可直接使用。</p>;
  const mirrors = info.mirrors?.map(key => mirrorNames[key]).join("、");
  return <div className="statement-status">
    {info.state === "fallback" && <p className="statement-ready">{info.source === "cfdb"
      ? "已缓存 cfdb 英文题面快照，可以直接分析。快照可能与最新官方题面有差异。"
      : "已缓存洛谷转载的英文题面，可以直接分析。"}</p>}
    <p role="status">{info.message || (mirrors
      ? `优先读取 Codeforces，失败后会用公开题号依次查询${mirrors}。`
      : "分析时会读取 Codeforces 官方题面。")}
      {waiting && ` ${new Date(readyAt).toLocaleTimeString("zh-CN")} 后可重试官方题面。`}</p>
    <div className="action-inline">
      <button type="button" className="button small subtle" disabled={busy || waiting || checking}
        onClick={async () => {
          setChecking(true);
          try { await onCheck(); } finally { setChecking(false); }
        }}>{checking ? "读取中…" : info.state === "unchecked" ? "检查题面" : "重试官方题面"}</button>
      <small className="muted">仅检查题面，不调用 AI</small>
    </div>
  </div>;
}

export type ManualSections = { description: string; input: string; output: string; examples: {input: string; output: string}[] };

// Keep every line visible for verification. Never silently drop notes or sample data.
export function splitStatement(text: string): ManualSections {
  const parts = text.trim().match(/^([\s\S]+?)\r?\n[ \t]*(?:Input|输入(?:格式)?)[ \t]*[：:]?[ \t]*\r?\n([\s\S]+?)\r?\n[ \t]*(?:Output|输出(?:格式)?)[ \t]*[：:]?[ \t]*\r?\n([\s\S]+)$/i);
  return parts ? { description: parts[1].trim(), input: parts[2].trim(), output: parts[3].trim(), examples: [] }
    : { description: text, input: "", output: "", examples: [] };
}

export function ManualStatement({ saved, previous, disabled, label, onSubmit }: {
  saved: string; previous?: ManualSections; disabled: boolean; label: string; onSubmit: (sections: ManualSections) => void;
}) {
  const [fields, setFields] = useState(() => previous ?? splitStatement(saved));
  const tooLong = new TextEncoder().encode(JSON.stringify(fields)).length > 60 * 1024;
  const labels = { description: "题目描述", input: "输入与约束", output: "输出要求、样例和备注" };
  return <details className="review-materials">
    <summary>补充题面后生成</summary>
    <form className="review-form" onSubmit={event => { event.preventDefault(); onSubmit(fields); }}>
      <p>{previous ? "已保留刚才提交的题面。" : saved ? "已填入复盘中保存的补充题面，请核对分段。" : "可将带有 Input 和 Output 标题的题面粘贴到题目描述中。"}
        仅将下列内容用于本次生成，不修改复盘或官方缓存。</p>
      {Object.entries(labels).map(([key, title]) => {
        const field = key as keyof typeof labels;
        return <label key={field}>{title}
          <textarea required disabled={disabled} rows={field === "description" ? 4 : 2}
            maxLength={12000} value={fields[field]} onChange={event => {
              const text = event.target.value;
              setFields(field === "description" && !fields.input && !fields.output
                ? splitStatement(text) : { ...fields, [field]: text });
            }} />
        </label>;
      })}
      {tooLong && <p role="alert">题面过长，请缩短至 60 KB 以内。</p>}
      <button className="button primary small" disabled={disabled || tooLong ||
        !fields.description.trim() || !fields.input.trim() || !fields.output.trim()}>使用补充题面生成 · {label}</button>
    </form>
  </details>;
}
