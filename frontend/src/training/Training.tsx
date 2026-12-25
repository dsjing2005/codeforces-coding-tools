import { useState } from "react";
import { problemUrl, useSnapshot } from "../api";
import { choiceLabels, focusLabel, scheduleLabels, type ReviewLocation } from "../diagnosis";
import { states, reassignmentNote } from "../followUpData";
import { statementOrigin } from "../statementInfo";
import { useRefreshAt } from "../time";
import { example } from "./example";
import { progress, type Case, type Detail, type Report } from "./progress";
import "./training.css";

type Open = (item: ReviewLocation, run: string) => void;
const topic = (item: Case) => focusLabel(item.topic, item.skill);

function evidenceLabel(e: Detail["evidence"][number]) {
  const source = e.source === "reflection" ? "个人反馈" : e.source === "answer" ? "追问回答" :
    e.ref?.startsWith("AC") ? "首次 AC 代码" : e.ref?.startsWith("C") ? "提交差异" : "提交代码";
  return [source, e.submissionId && "#" + e.submissionId, e.line && "第 " + e.line + " 行"].filter(Boolean).join(" · ");
}

function PassedBar({label, first, total}: {label:string; first:number; total:number}) {
  return <div className="training-bar">
    <span>{label}</span>
    <div aria-hidden="true"><i style={{width:(total ? first / total * 100 : 0) + "%"}}/></div>
    <strong>{total ? first + " / " + total : "—"}</strong>
  </div>;
}

export function TrainingCase({ item, detail, open }: { item:Case; detail:Detail; open?:Open }) {
  const result = progress(detail);
  const name = (p: Pick<Case,"contest"|"index"|"title">) => (open ? p.contest : "示例 ") + p.index + " · " + p.title;
  const original = detail.accepted ? "已通过" : detail.pending ? "判题中" : detail.attempts ? "未通过" : "无有效提交";
  return <article className="training-case">
    <header className="panel training-overview">
      <div className="section-heading">
        <h2>{topic(item)}</h2><span className="pill">{scheduleLabels[item.schedule]}</span>
      </div>
      <ol className="training-steps">
        <li><small>01　发现薄弱点</small><strong>{name(item)}</strong></li>
        <li><small>02　针对性训练</small><strong>已布置 {result.rows.length} 题 · {result.count} 题可比</strong></li>
        <li><small>03　训练成效</small><strong className={result.positive ? "improved" : ""}>{result.label}</strong></li>
      </ol>
    </header>
    <section className="panel training-stage">
      <h3><span>01</span>如何发现</h3>
      <div>
        <div className="section-heading"><h4>{name(item)}</h4>
          {open && <button className="button small" onClick={() => open(detail,item.run)}>查看原题复盘</button>}
        </div>
        <small>{item.day} · {detail.rating ?? "未定级"} · {detail.timelineComplete === false
          ? "历史提交记录不完整"
          : <>{detail.attempts} 次有效提交 · {original}{!!detail.pending && ` · ${detail.pending} 次待判`}</>}</small>
        {open && item.schedule === "inactive" && <p className="muted">
          这里保留了当时的诊断。打开原题复盘时会显示该题当前的复盘内容。
        </p>}
        <p>{detail.summary || "此记录没有保存诊断摘要。"}</p>
        {detail.reason && detail.reason !== detail.summary && <p>{detail.reason}</p>}
        <div className="training-meta">
          <span>{open ? choiceLabels[detail.choice] : "演示诊断"}{detail.model === "deepseek" ? " · DeepSeek" :
            detail.model === "local" ? " · Qwen" : ""}</span>
          <span>{detail.statement ? statementOrigin(detail.statement) : "未提供题面"}</span>
        </div>
        {detail.evidence.length > 0 ? <ul className="training-evidence">{detail.evidence.map((e,i) =>
          <li key={i}>{evidenceLabel(e)}{e.text && (e.source ? <q>{e.text}</q> : <code>{e.text}</code>)}</li>)}</ul>
          : <small>这条记录没有可展示的证据引用。</small>}
      </div>
    </section>
    <section className="panel training-stage">
      <h3><span>02</span>如何训练</h3>
      <div>
        <h4>{detail.practice || "围绕" + topic(item) + "练习"}</h4>
        {result.rows.map(({ item:exercise, excluded },i) =>
          <div className="training-exercise" key={exercise.id + "/" + exercise.position}>
            <div className="section-heading">
              <strong>{i+1}. {open ? <a href={problemUrl(exercise.contest,exercise.index)} target="_blank" rel="noreferrer">
                {name(exercise)}</a> : name(exercise)}</strong>
              <span className={"pill " + (exercise.outcome === "accepted" ? "ac" : "")}>
                {states[exercise.late ? "late" : exercise.outcome]}</span>
            </div>
            <small>{exercise.day} 布置 · {exercise.rating ?? "未定级"} · {exercise.matched ? "同考点" : "同主题"}
              {" · "}{exercise.attempts} 次有效提交{!!exercise.pending && ` · ${exercise.pending} 次待判`}
              {exercise.solvedDay && " · " + exercise.solvedDay + " 通过"}</small>
            {exercise.reassignedDay && <p className="muted">{reassignmentNote(exercise.reassignedDay)}</p>}
            {exercise.reason && <p>{exercise.reason}</p>}
            {exercise.task && <p><b>练习任务　</b>{exercise.task}</p>}
            <div className="section-heading"><small>{excluded ? "未计入比较 · " + excluded : "已计入比较"}</small>
              {open && <button className="button small" onClick={() => open(exercise,item.run)}>查看补练复盘</button>}</div>
          </div>)}
        {!result.rows.length && <p>{scheduleLabels[item.schedule]}。可在原题复盘中查看安排，实际选题以新练习组为准。</p>}
      </div>
    </section>
    <section className="panel training-stage">
      <h3><span>03</span>有没有改善</h3>
      <div>
        <h4 className={result.positive ? "improved" : ""}>{result.label}</h4>
        <p>{result.explanation}</p>
        {result.baseline && result.count > 0 && <ol className="training-attempts" aria-label="按布置顺序对比有效提交次数">
          <li><small>原题 · {detail.rating} 分</small><b>{detail.attempts} 次 · {original}</b></li>
          {result.rows.map(({item:exercise,excluded},i) => !excluded &&
            <li key={exercise.id + "/" + exercise.position}>
              <small>补练 {i+1} · {exercise.rating} 分</small>
              <b className={exercise.outcome === "accepted" ? "improved" : ""}>
                {exercise.attempts} 次 · {exercise.outcome === "accepted" ? "已通过" : "未通过"}
              </b>
            </li>)}
        </ol>}
        {result.baseline && result.count > 0 && <div className="training-chart">
          <div className="section-heading"><b>一次 AC 题数 / 可比题数</b><small>补练已通过 {result.passed} / {result.count} 题</small></div>
          <PassedBar label="原题" first={Number(result.originalFirst)} total={1}/>
          <PassedBar label="补练" first={result.first} total={result.count}/>
        </div>}
        <small>这里只比较本次诊断和直接关联的补练，结果不能证明已掌握考点。</small>
        <details><summary>怎样判断改善？</summary>
          <p>原题使用诊断时保留的提交记录。补练统计到首次 AC 或同题再次布置为止。结束后、再次布置前补过的结果仍计入。仅比较同一细分考点、难度相差不超过 100 分的新题，每题只计一次。待判、没有有效提交或已跳过的题不参与比较。跳过后再通过会显示通过结果，仍不计入比较。</p>
          <p>至少有两道可比题才给出判断。原题已通过时，补练用更少的提交通过算改善。原题未通过时，在原有尝试次数内通过算改善。全部达到才标为本组改善。原题首交通过时只比较能否保持。一次 AC 图单独展示首交表现。</p>
        </details>
      </div>
    </section>
  </article>;
}

type TrainingProps = {
  ready:boolean; run:string; select:(run:string)=>void; open:Open; practice:()=>void; back?:()=>void;
  pendingReviews:number;
};

export function Training({ revision, ...props }: TrainingProps & { revision:string }) {
  const [demo,setDemo] = useState(false);
  const url = props.run ? "/api/training?run=" + encodeURIComponent(props.run) : "/api/training";
  const snapshot = useSnapshot<Report>(demo ? null : url, revision);
  useRefreshAt(demo ? null : snapshot.data?.refreshAt, snapshot.retry);
  return <TrainingPanel {...props} {...snapshot} demo={demo} setDemo={setDemo}/>;
}

export function TrainingPanel({ ready, run, select, open, practice, back, pendingReviews, data, error, retry, demo, setDemo }:
  TrainingProps & { data:Report|null; error:string; retry:()=>void; demo:boolean; setDemo:(demo:boolean)=>void }) {
  const report = demo ? example : data;
  const detail = report?.detail;
  const selected = (demo || !run || run === detail?.run) && report?.cases.find(c => c.run === detail?.run);
  const missing = !demo && !!report && !selected && !!run;
  return <div className="training">
    <div className="training-controls">
      {back && <button className="button small" onClick={back}>返回补练追踪</button>}
      <div className="trend-tabs" role="group" aria-label="训练数据来源">
        <button aria-pressed={!demo} onClick={() => setDemo(false)}>我的训练</button>
        <button aria-pressed={demo} onClick={() => setDemo(true)}>查看演示</button>
      </div>
      {!demo && !!report?.cases.length && <select aria-label="选择薄弱点诊断" value={selected ? selected.run : ""}
        onChange={e => select(e.target.value)}>
        {!selected && <option value="" disabled>选择其他诊断</option>}
        {report.cases.map(c => <option key={c.run} value={c.run}>
          {topic(c)} · {c.contest}{c.index} · {c.day} · {scheduleLabels[c.schedule]}
        </option>)}
      </select>}
      {!demo && <button className="button small" onClick={retry}>刷新记录</button>}
      {!demo && run && (missing || error) && <button className="button small" onClick={() => select("")}>查看默认诊断</button>}
    </div>
    {demo ? <p className="notice">以下为虚构示例，仅演示从诊断到补练再到验证的过程，不计入个人数据。</p> :
      !ready && <p className="notice">请先在练习工作台完成账号绑定和同步，当前记录可能不完整。</p>}
    {!demo && error && <p className="notice" role="alert">{error}。{selected && "当前显示上次加载的记录。"}请刷新记录。</p>}
    {selected && detail ? <TrainingCase item={selected} detail={detail} open={demo ? undefined : open}/> :
      missing ? <p role="status" className="notice">所选诊断已不在追踪列表中，可能已重新分析或停止补练。请切换诊断。</p> :
      !error && (report ? <section className="panel training-empty">
        {pendingReviews > 0 ? <>
          <h2 role="status">正在处理 {pendingReviews} 条复盘</h2>
          <p>分析完成后这里会自动更新。有明确补练方向时，将展示诊断依据和后续练习。</p>
        </> : <>
          <h2>还没有可追踪的薄弱点</h2>
          <p>在练习题卡填写卡住的步骤，保存并分析。复盘识别出补练方向后，这里会展示诊断依据、实际布置的题目和后续表现。</p>
        </>}
        <div className="action-inline"><button className="button primary" onClick={practice}>前往练习工作台</button>
          <button className="button" onClick={() => setDemo(true)}>查看完整演示</button></div>
      </section> : <p role="status">正在读取训练记录…</p>)}
  </div>;
}
