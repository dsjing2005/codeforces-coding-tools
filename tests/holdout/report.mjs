// Standalone report. Treat all model and compiler output as text.
import {readFileSync,writeFileSync} from "node:fs";
import assert from "node:assert/strict";
import manifest from "./manifest.cjs";
const {version,dataset,tasks,band,bands,digest}=manifest;
const file=ext=>new URL("../../build/"+manifest.batch+ext,import.meta.url);
const data=JSON.parse(readFileSync(file("-judge-r2.json"),"utf8"));
assert.equal(data.config.dataset,dataset);
const escape=s=>String(s??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
  .replaceAll('"',"&quot;").replaceAll("'","&#39;");
const statuses={
  passed:"全部通过",truncated:"输出截断","generation-error":"生成未完成",
  "compile-error":"编译失败","compile-timeout":"编译超时","wrong-answer":"答案不符",
  "unsupported-import":"环境不支持","runtime-error":"运行异常",timeout:"运行超时",
  "output-limit":"输出过多","worker-error":"执行器异常"
};
const fmt=(n,d)=>d?(100*n/d).toFixed(0)+"%":"—";
const bandName=n=>n+"–"+(n+200);
const summary=data.total;
const thinkingLabel=manifest.limited?"Thinking · 推理上限 1024 token":"Thinking · 未单独限制推理";
const counters=new Map();
if(manifest.thinking){
  const source=JSON.parse(readFileSync(file("-real.json"),"utf8"));
  for(const [i,r] of data.results.entries()){
    const job=source.runs[i];
    assert.equal(r.job,digest(job));
    assert.equal(job.params.enable_thinking,true);
    counters.set(r.id,job.metrics);
  }
}
const tokenTotal=sortedRows=>sortedRows.every(r=>Number.isFinite(r.tokens))?
  sortedRows.reduce((s,r)=>s+r.tokens,0):"未知";
const elapsed=rows=>(rows.reduce((s,r)=>s+r.ms,0)/60000).toFixed(2);
const columns=[
  ["compiled","编译成功"],["sample","样例通过"],["random","全部随机通过"],["passed","全项通过"]
];
const cards=columns.map(([k,label])=>`<div><span>${label}</span><strong>${summary[k]}<small> / ${summary.attempts}</small></strong></div>`).join("");
const bandRows=Object.entries(data.byRating).map(([label,r])=>`
<tr><th scope="row">${label}</th><td>${r.attempts}</td><td>${r.generated}</td><td>${r.compiled}</td>
<td>${r.sample}</td><td>${r.boundary}</td><td>${r.random}</td>
<td><div class="bar"><i style="width:${r.attempts?100*r.passed/r.attempts:0}%"></i></div>
<b>${r.passed} / ${r.attempts}</b> · ${fmt(r.passed,r.attempts)}</td><td>${r.meanSeconds??"—"}</td></tr>`).join("");
const label={sample:"样例",boundary:"边界",random:"随机"};
const show=(title,s)=>`<div><b>${title}</b><pre>${escape(s)}</pre></div>`;
const sorted=data.results.slice().sort((x,y)=>x.rating-y.rating||x.id.localeCompare(y.id));
const rows=sorted.map(r=>{
  const t=tasks.find(x=>x.id===r.id);
  assert.equal(t.rating,r.rating);
  const [,contest,index]=r.id.match(/^(\d+)([A-Z]\d?)$/);
  const url="https://codeforces.com/problemset/problem/"+contest+"/"+index;
  const f=r.firstFailure;
  const m=counters.get(r.id);
  const checks=Object.entries(r.checks).map(([k,c])=>label[k]+" "+c.passed+"/"+c.total).join(" · ");
  const detail=f?`<p>首个反例 · ${label[f.kind]} · 用例序号 ${f.index}（从 0 开始）</p>
    <div class="cases">${show("输入",f.input)}${show("参考输出",f.expected)}${show("程序输出",f.actual??"无有效输出")}</div>`:
    r.error||r.diagnostic?show("错误",r.error||r.diagnostic):"";
  return `<details data-band="${band(t.rating)}" data-status="${escape(r.status)}">
  <summary><strong>${r.id}</strong><span>${r.rating}</span>
  <b class="${r.status==="passed"?"good":"bad"}">${escape(statuses[r.status]||r.status)}</b>
  <span>${checks||"未执行"}</span><span>${(r.ms/1000).toFixed(1)} 秒</span></summary>
  <section><a href="${url}" rel="noreferrer" target="_blank">查看 Codeforces 原题 ↗</a> · 输出 ${escape(r.tokens??"未知")} token
  ${m?`<p>推理 ${escape(m.reasoning_content_bytes??"未知")} 字节 · 最终答案 ${escape(m.content_bytes??"未知")} 字节 · 总解码 ${escape(m.predicted_ms??"未知")} ms · 独立思考耗时 ${escape(m.reasoning_ms??"未知")} ms</p>`:""}
  <p lang="en">${escape(t.statement.description)}</p>
  <p lang="en">Input · ${escape(t.statement.input)}<br>Output · ${escape(t.statement.output)}</p>
  ${detail}</section></details>`;
}).join("");
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline';base-uri 'none';form-action 'none'">
<title>CF50 · Qwen 离线评测</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f1f5f9;color:#1c3045;font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1150px;margin:auto;padding:32px 20px}header{background:#162639;color:white;border-radius:20px;padding:26px 30px}
h1{font-size:clamp(22px,4vw,34px);margin:6px 0}header p,header span,small{color:#bed0e2}header>span{letter-spacing:.08em}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;margin-top:24px}.cards strong{display:block;font-size:32px}small{font-size:16px}
h2{font-size:20px;margin:30px 0 12px}.panel{background:white;border-radius:14px;overflow:auto;border:1px solid #dee7ee}
table{width:100%;border-collapse:collapse;white-space:nowrap}td,th{padding:12px;text-align:center;border-bottom:1px solid #ebf0f4}
thead{background:#e4edf5;color:#44566e}td:nth-last-child(2){text-align:left}.bar{display:inline-block;background:#e4edf5;width:84px;margin-right:8px;height:10px;border-radius:4px;overflow:hidden}
i{height:100%;background:#128578;display:block}.note{color:#506680;font-size:14px}.filters{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:14px}
select,button{font:inherit;color:inherit;padding:6px;border:1px solid #c8d5df;border-radius:7px;background:white;cursor:pointer}
details{border-bottom:1px solid #e2e9ef}summary{padding:14px;display:grid;grid-template-columns:85px 65px 110px 1fr 85px;cursor:pointer;gap:10px}
summary:hover,details[open]{background:#f7fafc}summary strong:before{content:"▸ ";color:#5681b0}details[open] strong:before{content:"▾ "}
.good{color:#007367}.bad{color:#af3917}a{color:#155a98}section{padding:6px 20px 18px;overflow-wrap:anywhere}
.cases{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}pre{background:#e8eff5;padding:12px;white-space:pre-wrap;overflow-wrap:anywhere;border-radius:8px;max-height:300px;overflow:auto}
footer{font-size:13px;color:#526980;overflow-wrap:anywhere;padding-top:20px}
@media(max-width:720px){main{padding:15px 10px}.cards{grid-template-columns:1fr 1fr}summary{grid-template-columns:1fr 1fr 1fr;gap:5px}summary span:nth-last-child(2){grid-column:span 2;font-size:12px}.cases{grid-template-columns:1fr}}
</style>
<main><header><span>CF50 V1　/　QWEN3.5-4B Q4_K_M</span><h1>独立解题能力 · 本地对拍</h1>
<p>${data.complete?"已完成":"阶段结果"}　${summary.attempts} / 50 题 · ${manifest.promptVersion} · 上限 ${manifest.tokens} token · 每题首次生成 · 未向 Codeforces 提交</p>
<p>累计生成 ${elapsed(sorted)} 分钟 · 输出 ${tokenTotal(sorted)} token · 平均 ${summary.meanSeconds} 秒/题</p>
${manifest.thinking?`<p>${thinkingLabel} · 推理与答案共享预算 · 截断时答案为空 ${[...counters.values()].filter(m=>m.finish==="length"&&m.content_bytes===0).length} 题</p>`:""}
<div class="cards">${cards}</div></header>
<h2>各难度段表现</h2><div class="panel"><table><thead><tr><th>Rating</th><th>已测</th><th>有效题解</th><th>编译</th><th>样例</th><th>边界</th><th>随机</th><th>全项通过</th><th>平均生成秒数</th></tr></thead>
<tbody>${bandRows}</tbody></table></div>
<p class="note">各列按题计数。每题 1 个自编样例、1 个边界用例和 16 个固定种子随机小规模用例。全项通过率以已测题数为分母，含生成和编译失败。不是官方判定，不能推算账号 Rating。</p>
<h2>逐题结果</h2><p>${Object.entries(summary.failures).map(([k,n])=>escape(statuses[k]||k)+" "+n+" 题").join("　")}</p>
<div class="filters"><select id="band" aria-label="选择难度"><option value="">全部难度</option>
${bands.map(b=>'<option value="'+b+'">'+bandName(b)+'</option>').join("")}</select>
<select id="status" aria-label="选择结果"><option value="">全部结果</option>
${Object.entries(statuses).map(([k,v])=>'<option value="'+k+'">'+v+' ('+sorted.filter(r=>r.status===k).length+')</option>').join("")}</select>
<button id="reset">重置筛选</button><span id="num" aria-live="polite"></span></div>
<div class="panel">${rows}</div>
<footer>点击题目查看重述和首个反例。Clang / WebAssembly，未验证原生环境或最大规模。种子 ${data.seed}。<br>题集 SHA-256　${dataset}<br>用例 SHA-256　${data.testsHash}</footer></main>
<script>
const b=document.getElementById("band"),s=document.getElementById("status");
function filter(){let count=0;for(const d of document.querySelectorAll("details")){
d.hidden=Boolean((b.value&&b.value!==d.dataset.band)||(s.value&&s.value!==d.dataset.status));
if(!d.hidden)count++}document.getElementById("num").textContent=count+" 题"}
b.onchange=s.onchange=filter;document.getElementById("reset").onclick=()=>{b.value=s.value="";filter()};filter()
</script></html>`;
writeFileSync(file(".html"),html);
if(data.complete){
  assert.equal(sorted.length,50);
  const lines=[
    "# CF50 v1 首次生成记录 · "+manifest.promptVersion+" · "+manifest.tokens+" token"+(manifest.thinking?" · "+thinkingLabel:""), "",
    "详见[评测口径与限制](cf50.md)。各列按题计数，包含生成失败。全项通过仅代表本地 18 个用例均符合预期。", "",
    `共计 ${elapsed(sorted)} 分钟，输出 ${tokenTotal(sorted)} token。计时取后端每道题报告的耗时之和，包含失败，不计离线编译和执行。`, "",
    "| Rating | 题数 | 有效题解 | 编译 | 样例 | 边界 | 随机全过 | 全项通过 | 平均秒数 |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...Object.entries({...data.byRating,"合计":summary}).map(([name,r])=>
      `| ${name} | ${r.attempts} | ${r.generated} | ${r.compiled} | ${r.sample} | ${r.boundary} | ${r.random} | ${r.passed} | ${r.meanSeconds} |`),
    "",Object.entries(summary.failures).map(([k,n])=>statuses[k]+" "+n+" 题").join("，")+"。","",
    "| 题号 | Rating | 结果 | 样例 | 边界 | 随机 | 生成秒数 | 输出 token |",
    "| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |",
    ...sorted.map(r=>{
      const part=k=>r.checks[k]?r.checks[k].passed+"/"+r.checks[k].total:"—";
      return `| ${r.id} | ${r.rating} | ${statuses[r.status]} | ${part("sample")} | ${part("boundary")} | ${part("random")} | ${(r.ms/1000).toFixed(2)} | ${r.tokens??"未知"} |`;
    }),"","## 复现标识","",
    ...Object.entries({...data.config,testsHash:data.testsHash,evaluator:data.evaluator,node:data.node,
      attempts:digest(data.results.map(r=>r.job)),traces:digest(data.results.map(r=>r.trace??r.status))})
      .map(([k,v])=>"- "+k+"　`"+v+"`"),""
  ];
  writeFileSync(file(".md"),lines.join("\n"));
}
console.log(version,summary);
