import { useCallback, useEffect, useRef, useState } from "react";
import { call, usePolling } from "./api";

type Run = {
  id: string; level: number; state: "queued" | "running" | "done" | "failed";
  result: Record<string,string> | null; resultSource: string | null; stale: boolean;
  ms: number | null; metrics: { prompt_tokens?: number; completion_tokens?: number };
  error: string | null; version: string; source: string;
};
const pending = (run: Run) => run.state === "queued" || run.state === "running";
const origin = (value: string | null) => value === "manual" ? "手动题面" : "官方题面";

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

export function Assist({id, position}: {id: string; position: number}) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [manual, setManual] = useState(false);
  const [description, setDescription] = useState("");
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [examples, setExamples] = useState([{input:"",output:""}]);
  const [show, setShow] = useState(false);
  const sequence = useRef(0);
  const read = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const response = await call<{runs:Run[]}>(`/api/assist?id=${encodeURIComponent(id)}&position=${position}`);
      if (current !== sequence.current) return;
      setRuns(response.runs);
      setReady(true);
      setError("");
    } catch (e) {
      if (sequence.current === current) setError((e as Error).message);
    }
  },[id,position]);
  useEffect(() => { void read(); return () => { ++sequence.current; }; },[read]);
  usePolling(read,1500,!busy && runs.some(pending),false);
  async function request(level: number) {
    setBusy(true);
    setError("");
    ++sequence.current;
    try {
      await call("/api/assist", {id,position,key:crypto.randomUUID(),level,role:level?"hint":"solver",
        ...(level ? {progress} : {}),
        ...(manual ? {manual:{description,input,output,examples:examples.filter(x=>x.input||x.output)}} : {})});
      if (!level) setShow(true);
      await read();
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  }
  const hints = runs.filter(r=>r.level);
  const solver = runs.find(r=>!r.level);
  const next = [1,2,3].find(n=>!hints.some(h=>h.level===n));
  const disabled = !ready || busy;
  function render(run:Run) {
    return <div className="assist-result" key={run.level}>
      <div className="action-inline">
        <strong>{run.level ? run.level+" 级提示" : "完整题解"}</strong>
        <small className="muted">{origin(run.source)} · {run.version}</small>
        {pending(run) ? <span role="status">{run.state==="queued"?"排队中…":"本地生成中…"}</span> :
          <button className="button small subtle" disabled={disabled} onClick={()=>void request(run.level)}>
            {run.error ? "重试" : "重新生成"}</button>}
      </div>
      {run.error && <p role="alert" className="notice">{run.error}</p>}
      {run.stale && <p>以下为上次成功结果（{origin(run.resultSource)}），可能已过期。</p>}
      {run.result && (run.level ? <>
        <p className="review-text">{run.result.hint}</p>
        <p className="review-text"><b>自测</b>　{run.result.question}</p>
      </> : <Solution key={run.id} result={run.result}/>)}
      {!pending(run) && <small className="muted">本次耗时 {run.ms===null?"未知":(run.ms/1000).toFixed(1)+" 秒"} · 输入 / 输出 token　{run.metrics.prompt_tokens??"未知"} / {run.metrics.completion_tokens??"未知"}</small>}
    </div>;
  }
  return <section className="assist" aria-label="本地解题辅助">
    <div className="action-inline">
      {next && <button className="button small" disabled={disabled || hints.some(h=>h.state!=="done")}
        onClick={()=>void request(next)}>{next===1?"给我提示":"再提示一点"} · 本地 Qwen</button>}
      <button className="button small subtle" disabled={disabled}
        onClick={()=>solver ? setShow(!show) : void request(0)}>
        {show && solver ? "收起题解" : "查看完整题解"} · 本地 Qwen</button>
    </div>
    <details className="assist-input">
      <summary>补充进度或手动题面</summary>
      <div className="review-form">
        <label>我想到哪了（仅用于本次提示，不保存到复盘）
          <textarea rows={2} maxLength={600} value={progress} onChange={e=>setProgress(e.target.value)}/></label>
        <label><span><input type="checkbox" checked={manual} onChange={e=>setManual(e.target.checked)}/> 使用手动题面，不覆盖官方缓存</span></label>
        {manual && <>
          <small>仅填写题面材料，包括约束和图片中的必要条件。请勿粘贴题解或提交代码。</small>
          <label>题目描述与约束<textarea rows={4} value={description} onChange={e=>setDescription(e.target.value)}/></label>
          <label>输入格式<textarea value={input} onChange={e=>setInput(e.target.value)}/></label>
          <label>输出格式<textarea value={output} onChange={e=>setOutput(e.target.value)}/></label>
          {examples.map((sample,i) => <div key={i} className="assist-example">
            {(["input","output"] as const).map(k=><label key={k}>样例 {i+1} {k==="input"?"输入":"输出"}
              <textarea value={sample[k]} onChange={e=>setExamples(examples.map((s,j)=>j===i?{...s,[k]:e.target.value}:s))}/></label>)}
          </div>)}
          <button className="button small" onClick={()=>setExamples([...examples,{input:"",output:""}])}>添加样例</button>
        </>}
      </div>
    </details>
    {error && <div className="notice" role="alert">{error} <button className="button small" onClick={()=>void read()}>刷新进度</button></div>}
    {hints.map(render)}
    {solver && show && render(solver)}
  </section>;
}
