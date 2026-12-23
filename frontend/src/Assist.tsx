import { useState } from "react";
import { nextHint, pending, useAssist, type Run } from "./useAssist";
import { modelLabel, type ModelSelection } from "./model";
import { ManualStatement, type ManualSections } from "./Statement";

const origin = (value: string | null) => value === "manual" ? "手动题面" :
  value === "luogu" ? "洛谷转载英文题面" : "官方题面";

function Solution({ result }: {result: Record<string,string>}) {
  const [notice, setNotice] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(result.code);
      setNotice("已复制");
    } catch { setNotice("无法访问剪贴板，请展开代码手动复制"); }
  }
  return <div className="review-materials">
    <strong>模型题解 · 未运行</strong>
    {[["关键观察","observation"],["算法","algorithm"],["正确性论证","proof"],
      ["时间复杂度","time"],["空间复杂度","space"],["边界用例与模型预期","boundaries"]].map(([label,key]) =>
      <p className="review-text" key={key}><b>{label}</b>　{result[key]}</p>)}
    <div className="action-inline">
      <button className="button small" onClick={copy}>复制 GNU C++17 代码</button>
      <small role="status">{notice}</small>
    </div>
    <details><summary>展开代码</summary><pre tabIndex={0}><code>{result.code}</code></pre></details>
  </div>;
}

export function AssistResult({ run, disabled, nextLabel, saved, draft, request, cancel }: {
  run: Run; disabled: boolean; nextLabel: string; saved: string; draft?: ManualSections;
  request: (level: number, manual?: ManualSections) => void; cancel: (run: Run) => void;
}) {
  const cancelled = run.state === "cancelled";
  const progress = run.state === "queued" ? "排队中…" :
    run.cloudStarted ? "已发送至云端，等待结果…" : run.canCancel ? "准备材料中…" : "生成中…";
  return <div className="assist-result">
    <div className="action-inline">
      <strong>{run.level ? run.level+" 级提示" : "完整题解"}</strong>
      <small className="muted">{modelLabel(run.model)} · {pending(run) && !run.cloudStarted && run.source === "official"
        ? "自动获取题面" : origin(run.source)} · {run.version}</small>
      {pending(run) ? <>
        <span role="status">{progress}</span>
        {run.canCancel && <button className="button small subtle" disabled={disabled}
          onClick={() => cancel(run)}>取消生成</button>}
      </> : <button className="button small subtle" disabled={disabled} onClick={() => request(run.level)}>
        {run.state === "failed" ? "重试" : "重新生成"}{run.source === "manual" && "（自动获取题面）"} · {nextLabel}
      </button>}
    </div>
    {run.error && <p role={cancelled ? "status" : "alert"} className={cancelled ? "muted" : "notice"}>{run.error}</p>}
    {(run.state === "failed" || (cancelled && draft)) && <ManualStatement saved={saved} previous={draft}
      label={nextLabel} disabled={disabled} onSubmit={manual => request(run.level, manual)} />}
    {run.stale && <p>以下为上次成功结果（{modelLabel(run.resultModel)} · {origin(run.resultSource)}），可能已过期。</p>}
    {run.result && (run.level ? <>
      <p className="review-text">{run.result.hint}</p>
      <p className="review-text"><b>自测</b>　{run.result.question}</p>
    </> : <Solution key={run.id} result={run.result}/>)}
    {!pending(run) && !cancelled && <small className="muted">本次耗时 {run.ms===null?"未知":(run.ms/1000).toFixed(1)+" 秒"} · 输入 / 输出 token　{run.metrics.prompt_tokens??"未知"} / {run.metrics.completion_tokens??"未知"}</small>}
  </div>;
}

export function Assist({id, position, nextModel}: {id: string; position: number; nextModel: ModelSelection}) {
  const nextLabel = modelLabel(nextModel.name);
  const { runs, savedStatement, disabled, busy, error, request, cancel, refresh } = useAssist(id, position, nextModel.name);
  const [manualDrafts, setManualDrafts] = useState<Record<number, ManualSections>>({});
  const [show, setShow] = useState(false);
  function generate(level: number, manual?: ManualSections) {
    if (manual) setManualDrafts(previous => ({ ...previous, [level]: manual }));
    if (!level) setShow(true);
    void request(level, manual);
  }
  const hints = runs.filter(r=>r.level);
  const solver = runs.find(r=>!r.level);
  const next = nextHint(hints);
  const render = (run: Run) => <AssistResult key={run.level} run={run} disabled={disabled} nextLabel={nextLabel}
    saved={savedStatement} draft={manualDrafts[run.level]} request={generate} cancel={cancel} />;
  return <section className="assist" aria-label="解题辅助">
    <div className="action-inline">
      {next && <button className="button small" disabled={disabled}
        onClick={() => generate(next)}>{next===1?"给我提示":"再提示一点"} · {nextLabel}</button>}
      <button className="button small subtle" disabled={!solver && disabled}
        onClick={() => solver ? setShow(!show) : generate(0)}>
        {show && solver ? "收起题解" : solver && pending(solver) ? "查看题解进度" :
          solver && !solver.result ? "查看题解状态" : "查看完整题解"} · {solver ? modelLabel(solver.model) : nextLabel}</button>
    </div>
    {error && <div className="notice" role="alert">{error} <button className="button small" disabled={busy}
      onClick={refresh}>刷新进度</button></div>}
    {hints.map(render)}
    {solver && show && render(solver)}
  </section>;
}
