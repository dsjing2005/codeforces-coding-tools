// Pair first attempts by frozen task order. Never combine the best of two runs.
import assert from "node:assert/strict";
import {readFileSync, writeFileSync} from "node:fs";
import manifest from "./manifest.cjs";
import {verify} from "./cases.mjs";

const {version,dataset,tasks,digest,band,bands,compact,thinking}=manifest;
const left=thinking?"关闭":compact?"原版":"4096",right=manifest.limited?"开启并限制推理至 1024":thinking?"开启":compact?"精简版":"8192";
const file=suffix=>new URL("../../build/"+version+suffix,import.meta.url);
const read=suffix=>JSON.parse(readFileSync(file(suffix),"utf8"));
const hash=verify();
function load(prefix,budget){
  const raw=read(prefix+"-real.json"), judge=read(prefix+"-judge-r2.json");
  assert.equal(raw.config.dataset,dataset);
  assert.equal(raw.config.kind,"real");
  assert.equal(raw.created,judge.origin);
  assert.deepEqual(raw.config,judge.config);
  assert.equal(judge.testsHash,hash);
  assert.equal(judge.officialVerdict,null);
  if(!process.argv.includes("--progress") || !prefix){
    assert.ok(raw.complete && judge.complete,"Wait for both judges to complete");
    assert.equal(raw.runs.length,50);
    assert.equal(judge.results.length,50);
  }
  for(const [i,r] of judge.results.entries()){
    const job=raw.runs[i], task=tasks[(i%5)*10+Math.floor(i/5)];
    assert.equal(job.problem,task.id);
    assert.equal(r.id,task.id);
    assert.equal(r.rating,task.rating);
    assert.equal(job.statement,digest(task.statement));
    assert.equal(r.job,digest(job));
    assert.equal(job.prompt,prefix && compact?manifest.promptVersion:"assist-v1");
    assert.ok(job.fingerprint);
    assert.deepEqual(job.params,{context:16384,enable_thinking:thinking && !!prefix,max_tokens:budget,seed:42,temperature:0,timeout:240,
      ...(manifest.limited && prefix?{reasoning_budget:1024}:{})});
    assert.equal(r.ms,job.ms);
    assert.ok(Number.isFinite(r.ms));
    assert.equal(r.tokens,job.metrics.completion_tokens??null);
  }
  return {raw,judge};
}
const thinkingName=manifest.limited?"-thinking-1024":"-thinking";
const a=load("",4096), b=thinking?load(thinkingName,4096):compact?load("-compact",4096):load("-8192",8192);
assert.equal(b.raw.config.baseline,digest(a.raw));
const {baseline,binary,...rest}=b.raw.config;
assert.deepEqual({...rest,binary:a.raw.config.binary},a.raw.config);
for(const k of ["node","engine","seed","testsHash"])assert.deepEqual(a.judge[k],b.judge[k]);

const pairs=b.judge.results.map((y,i)=>{
  const x=a.judge.results[i],old=a.raw.runs[i],next=b.raw.runs[i];
  if(compact)assert.notEqual(next.fingerprint,old.fingerprint,y.id);
  else {
    assert.equal(next.fingerprint,old.fingerprint,y.id);
    if(!thinking && next.metrics.prompt_tokens!=null)assert.equal(next.metrics.prompt_tokens,old.metrics.prompt_tokens,y.id);
  }
  return {id:y.id,x,y,same:!!old.code && old.code===next.code};
});
const passed=r=>r.status==="passed";
const sum=(rows,k)=>rows.reduce((n,r)=>n+r[k],0);
const ids=rows=>rows.map(r=>r.id).join("、")||"无";
const gains=pairs.filter(({x,y})=>!passed(x)&&passed(y));
const losses=pairs.filter(({x,y})=>passed(x)&&!passed(y));
const cut=pairs.filter(({x})=>x.status==="truncated");
const changed=pairs.filter(({x,same})=>x.generated&&!same);
const lines=[thinking?"# CF50 Thinking 对照记录 · 4096 token":compact?"# CF50 提示词对照记录 · 4096 token":"# CF50 输出预算对照记录","",
  "同题按首次生成配对，保留所有失败。全项通过指本地样例、边界和 16 个随机小规模测试全部符合预期。","",
  "| "+(thinking?"Thinking":compact?"提示词":"输出上限")+" | 题数 | 有效题解 | 编译 | 样例 | 全项通过 | 截断 | 输出 token | 累计分钟 | 平均秒/题 |",
  "| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"];
for(const key of ["x","y"]){
  const rows=pairs.map(p=>p[key]);
  const total=sum(rows,"ms");
  const values=[key==="x"?left:right,rows.length,rows.filter(r=>r.generated).length,
    rows.filter(r=>r.compiled).length,rows.filter(r=>r.checks.sample?.passed===1).length,
    rows.filter(passed).length,rows.filter(r=>r.status==="truncated").length,
    rows.every(r=>Number.isFinite(r.tokens))?sum(rows,"tokens"):"未知",
    (total/60000).toFixed(2),(total/1000/rows.length).toFixed(2)];
  lines.push("| "+values.join(" | ")+" |");
}
const deltaMs=pairs.reduce((n,p)=>n+p.y.ms-p.x.ms,0);
const sameTrace=pairs.filter(({x,y})=>x.trace && x.trace===y.trace).length;
lines.push("", "新增通过（"+ids(gains)+"），退步（"+ids(losses)+"）。"+
  (compact||thinking?"":"原有代码发生变化（"+ids(changed)+"）。"),
  "", "代码逐字一致 "+pairs.filter(p=>p.same).length+" 题，执行轨迹摘要一致 "+sameTrace+
    " 题。生成耗时变化 "+(deltaMs/60000).toFixed(2)+" 分钟（"+(100*deltaMs/pairs.reduce((n,p)=>n+p.x.ms,0)).toFixed(1)+"%）。",
  "", `| Rating | 已测 | ${left} 全项通过 | ${right} 全项通过 | ${left} 截断 | ${right} 截断 |`,
  "| --- | ---: | ---: | ---: | ---: | ---: |");
for(const n of bands){
  const g=pairs.filter(p=>band(p.x.rating)===n);
  lines.push("| "+[n+"–"+(n+200),g.length,...["x","y"].map(k=>g.filter(p=>passed(p[k])).length),
    ...["x","y"].map(k=>g.filter(p=>p[k].status==="truncated").length)].join(" | ")+" |");
}
lines.push("","## 原先截断的题目","",
  `| 题号 | ${right} 结果 | 输出 token | ${left} 秒 | ${right} 秒 |`,"| --- | --- | ---: | ---: | ---: |");
for(const {id,x,y} of cut){
  lines.push("| "+[id,y.status,y.tokens??"未知",(x.ms/1000).toFixed(2),(y.ms/1000).toFixed(2)].join(" | ")+" |");
}
if(thinking){
  const metrics=pairs.map((_,i)=>b.raw.runs[i].metrics);
  const observed=metrics.filter(m=>m.reasoning_content_bytes>0||m.reasoning_tokens>0).length;
  const before=metrics.filter(m=>m.finish==="length"&&m.content_bytes===0).length;
  const during=metrics.filter(m=>m.finish==="length"&&m.content_bytes>0).length;
  const seconds=n=>Number.isFinite(n)?(n/1000).toFixed(2):"未知";
  const total=k=>metrics.every(m=>Number.isFinite(m[k]))?seconds(sum(metrics,k)):"未知";
  const note=`检测到推理活动 ${observed} 题。截断时最终答案为空 ${before} 题，已有部分答案 ${during} 题。总解码秒数 ${total("predicted_ms")}，独立思考秒数 ${total("reasoning_ms")}。`;
  console.log(note);
  lines.push("","## 推理与答案","",note,"",
    "输出上限由推理和最终答案共享。解码时间包含两者。字节数按 UTF-8 计，不换算成 token 或时长。服务模板会影响实际输入 token 数。","",
    "| 题号 | 关闭结果 | 开启结果 | 推理字节 | 答案字节 | 总输出 token | 解码秒 | 独立思考秒 |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |");
  for(const [i,{id,x,y}] of pairs.entries()){
    const m=metrics[i];
    lines.push("| "+[id,x.status,y.status,m.reasoning_content_bytes??"未知",m.content_bytes??"未知",
      y.tokens??"未知",seconds(m.predicted_ms),seconds(m.reasoning_ms)].join(" | ")+" |");
  }
}
if(compact){
  const groups=new Map();
  for(const [i,{id,y}] of pairs.entries()){
    if(passed(y))continue;
    const r=b.raw.runs[i];
    let reason=y.status;
    if(reason==="generation-error"){
      if(r.metrics.profile?.sizes?.missing>0)reason="模型要求补充材料或判为不支持";
      else if(/字段|代码|JSON/.test(r.error??""))reason="字段或代码结构错误";
    }
    if(!groups.has(reason))groups.set(reason,[]);
    groups.get(reason).push(id);
  }
  lines.push("","## 精简版失败分类","",
    "按程序记录的首个失败统计。模型要求补充材料不代表题面确实缺失。","",
    "| 类别 | 题数 | 题号 |","| --- | ---: | --- |");
  for(const [reason,list] of groups)lines.push("| "+reason+" | "+list.length+" | "+list.join("、")+" |");
}
lines.push("","## 复现标识","",
  "两组按题核对了模型与服务文件、提示版本、输入指纹、其余推理参数和用例摘要。后端分别构建。耗时来自后端，包含失败，未计入编译和执行。详见[运行方法与限制](cf50.md)。","",
  "- "+left+" 生成记录 SHA-256　"+baseline,
  "- "+right+" 生成记录 SHA-256　"+digest(b.raw),
  "- "+right+" 后端 SHA-256　"+binary,
  "- 用例 SHA-256　"+hash,"");
console.log(lines.slice(5,9).join("\n"));
console.log("Formerly truncated:",cut.map(p=>p.id+" "+p.y.status).join(", "));
if(!process.argv.includes("--progress"))writeFileSync(file(thinking?thinkingName+"-comparison.md":compact?"-prompt.md":"-comparison.md"),lines.join("\n"));
