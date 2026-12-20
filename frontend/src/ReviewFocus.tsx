import { useState } from "react";
import { topicLabels } from "./useDashboard";

type Option = { key: string; topic: string; label: string; criterion: string; marked: boolean };
export const choiceLabels = {
  manual: "手动指定", changed: "用户改选", suggested: "确认本地预选", confirmed: "确认模型建议",
  legacy: "历史诊断", reinforcement: "近期巩固", retry: "受阻后换题", note: "笔记匹配",
};
export type Target = { topic: string; skillKey?: string; skillLabel?: string; source: keyof typeof choiceLabels };
export function targetLabel(target: Target) {
  return target.skillLabel ?? topicLabels[target.topic] ?? target.topic;
}
export type Focus = {
  run: string; revision: number; state: "pending" | "confirmed" | "dismissed";
  topic: string; skill: string; assigned: boolean; suggested: boolean; conflict: boolean; manual: boolean; options: Option[];
};

export function ReviewFocus({ focus, disabled, onChoose, previous, assignment }: {
  focus: Focus; disabled: boolean; previous?: Target; assignment?: Target;
  onChoose: (topic: string, skill: string, dismiss: boolean) => void;
}) {
  const [topic, setTopic] = useState(focus.topic);
  const [skill, setSkill] = useState(focus.skill);
  const [editing, setEditing] = useState(focus.state === "pending");
  const options = focus.options.filter(option => option.topic === topic);
  const selected = options.find(option => option.key === skill);
  const current = focus.options.find(option => option.key === focus.skill);
  const changed = topic !== focus.topic || skill !== focus.skill;
  const confirmed = focus.state === "confirmed";
  const matches = (target: Target) => topic === target.topic && skill === (target.skillKey ?? "");
  const dismiss = () => onChoose("", "", true);

  return <section className="review-focus" aria-label="确认薄弱点">
    <strong role="status">{focus.state === "pending" ? (focus.manual ? "也可以自己指定补练方向" : "这次真正卡在哪里？")
      : confirmed ? `${focus.manual ? "手动指定" : "已确认"} · ${current?.label ?? topicLabels[focus.topic] ?? focus.topic}`
      : "已取消本次复盘的后续补练"}</strong>
    {editing && !focus.assigned ? <>
      {previous && !matches(previous) && <div className="action-inline">
        <span>上次已确认 · {targetLabel(previous)}</span>
        <button type="button" className="button small subtle" disabled={disabled}
          onClick={() => { setTopic(previous.topic); setSkill(previous.skillKey ?? ""); }}>选回上次方向</button>
      </div>}
      {focus.suggested && !changed && <p className={focus.conflict ? "notice" : "muted"}>
        {focus.conflict ? `本地根据你描述的困难预选了「${selected?.label}」，与模型建议不同。请核对后再确认。`
          : "模型只确定了主题。以下考点根据你提到的术语和本题标注预选，请核对是否符合实际困难。"}
      </p>}
      <div className="focus-selectors">
        <label>算法主题<select value={topic} disabled={disabled}
          onChange={event => { setTopic(event.target.value); setSkill(""); }}>
          {!topic && <option value="" disabled>请选择主题</option>}
          {Object.entries(topicLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>补练考点<select value={skill} disabled={disabled || !topic} onChange={event => setSkill(event.target.value)}>
          <option value="">只按主题练习</option>
          {options.map(option => <option key={option.key} value={option.key}>
            {option.label}{option.marked ? " · 本题标注" : ""}
          </option>)}
        </select></label>
      </div>
      <p className="muted">{!topic ? "模型未确定薄弱点，选择后将按你的指定安排补练。"
        : selected ? `${selected.criterion}　只选同考点变式。` : "按主题选题，不限定具体考点。"}
        本地确认，无需再次调用模型。</p>
      {assignment && topic && (skill || !matches(assignment)) && <p className="muted">{matches(assignment)
        ? "和本题补练目标相同，确认后将开启新一轮，保留历史通过数。"
        : `本题原目标是「${targetLabel(assignment)}」。新方向单独安排。`}</p>}
      <div className="action-inline">
        <button className="button small primary" disabled={disabled || !topic || (confirmed && !changed)}
          onClick={() => onChoose(topic, skill, false)}>{changed && focus.topic ? "按改选方向补练" : "确认并安排补练"}</button>
        {focus.state === "pending"
          ? <button className="button small subtle" disabled={disabled} onClick={dismiss}>这次不补练</button>
          : <button className="button small subtle" disabled={disabled} onClick={() => {
              setTopic(focus.topic); setSkill(focus.skill); setEditing(false);
            }}>取消修改</button>}
      </div>
    </> : <div className="action-inline">
      {!focus.assigned && <button className="button small" disabled={disabled} onClick={() => setEditing(true)}>
        {confirmed ? "修改方向" : "重新选择"}
      </button>}
      {confirmed && <button className="button small subtle" disabled={disabled} onClick={dismiss}>
        {focus.assigned ? "停止后续补练" : "取消补练"}
      </button>}
      {focus.assigned && <small>已布置的题目保留。改选方向需重新分析。</small>}
    </div>}
  </section>;
}
