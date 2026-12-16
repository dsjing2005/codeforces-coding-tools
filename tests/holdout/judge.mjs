import assert from "node:assert/strict";
import {readFileSync,writeFileSync,renameSync,existsSync} from "node:fs";
import {setTimeout as sleep} from "node:timers/promises";
import {compile,run,config} from "../judge/runner.mjs";
import manifest from "./manifest.cjs";
import {suite,verify,seed} from "./cases.mjs";

const {version,dataset,tasks,digest,bands,band,batch,tokens}=manifest;
const testsHash=verify();
assert.equal(testsHash,"1dd88fadb5262d633575dece8ce01cf7533ea2c9e48a41eae15fc12613dc2895");
const url=name=>new URL("../../build/"+batch+"-"+name,import.meta.url);
const output="judge-r2.json";
const read=name=>JSON.parse(readFileSync(url(name),"utf8"));
const follow=process.argv.includes("--follow");
const original=manifest.trace?JSON.parse(readFileSync(new URL("../../build/"+version+"-real.json",import.meta.url),"utf8")):null;
const subset=original?.runs.filter(r=>r.metrics.finish==="length");
const load=()=>{
  const r=read("real.json");
  assert.equal(r.config.dataset,dataset);
  assert.equal(r.config.kind,"real");
  assert.equal(r.config.version,version);
  assert.ok(r.runs.length<=tasks.length);
  assert.equal(new Set(r.runs.map(x=>x.problem)).size,r.runs.length);
  if(subset){
    assert.equal(r.config.baseline,digest(original));
    for(const [i,run] of r.runs.entries()){
      assert.equal(run.problem,subset[i].problem);
      assert.equal(run.fingerprint,subset[i].fingerprint);
    }
  }
  if(r.complete)assert.equal(r.runs.length,subset?.length??tasks.length);
  return r;
};
const initial=load();
if(!initial.complete && !follow)throw Error("Incomplete batch: resume --holdout-real or use --follow");
const evaluator=digest(["./judge.mjs","../judge/compile.mjs","../judge/execute.mjs","../judge/runner.mjs",
  "../judge/package-lock.json"].map(p=>readFileSync(new URL(p,import.meta.url),"utf8").replaceAll("\r\n","\n")));
const signature=digest([initial.created,initial.config,testsHash,config,evaluator,process.version]);
const report=process.argv.includes("--resume")&&existsSync(url(output)) ? read(output) :
  {signature,version,origin:initial.created,config:initial.config,testsHash,seed,evaluator,
   engine:config,node:process.version,complete:false,officialVerdict:null,results:[]};
assert.equal(report.signature,signature,"Inputs changed: rerun without --resume");
const normalize=s=>s.trim().split(/\s+/).join(" ");
function judge(job) {
  const task=tasks.find(t=>t.id===job.problem);
  assert.equal(digest(task.statement),job.statement);
  assert.equal(job.prompt,manifest.promptVersion);
  assert.equal(job.params.seed,42);
  assert.equal(job.params.max_tokens,tokens);
  assert.equal(job.params.enable_thinking,manifest.thinking);
  assert.equal(job.params.reasoning_budget,manifest.limited?1024:undefined);
  const r={id:task.id,rating:task.rating,job:digest(job),ms:job.ms,tokens:job.metrics.completion_tokens??null,
    generated:false,compiled:false,checks:{},status:"generation-error"};
  if(job.state!=="done" || !job.code){
    r.status=job.metrics.finish==="length"?"truncated":"generation-error";
    r.error=job.error;
    return r;
  }
  r.generated=true;
  const binary=compile(job.code);
  r.compileMs=binary.ms;
  if(binary.status!=="ok") {
    r.status=binary.status;
    r.diagnostic=binary.message;
    return r;
  }
  r.compiled=true;
  const trace=[];
  for(const [index,c] of suite(task).entries()) {
    const t=run(binary.data,c.input);
    const status=t.status==="ok"&&normalize(t.stdout)!==normalize(c.expected)?"wrong-answer":t.status;
    const counts=r.checks[c.kind]??={passed:0,total:0};
    counts.total++;
    trace.push([c.kind,c.input,c.expected,status,t.stdout]);
    if(status==="ok") counts.passed++;
    else {
      r.firstFailure??={index,kind:c.kind,input:c.input,expected:c.expected,actual:t.stdout,status};
      if(status!=="wrong-answer")break;
    }
  }
  r.trace=digest(trace);
  r.status=r.firstFailure?.status??"passed";
  return r;
}
function summary(rows) {
  const count=f=>rows.filter(f).length;
  const times=rows.map(x=>x.ms).filter(Number.isFinite).sort((a,b)=>a-b);
  const failures={};
  for(const row of rows)if(row.status!=="passed")failures[row.status]=(failures[row.status]||0)+1;
  return {attempts:rows.length,generated:count(r=>r.generated),compiled:count(r=>r.compiled),
    sample:count(r=>r.checks.sample?.passed===1),boundary:count(r=>r.checks.boundary?.passed===1),
    random:count(r=>r.checks.random?.passed===16),passed:count(r=>r.status==="passed"),
    meanSeconds:times.length?+(times.reduce((a,b)=>a+b,0)/times.length/1000).toFixed(2):null,
    failures};
}
function save() {
  report.byRating=Object.fromEntries(bands.map(b=>[b+"-"+(b+200),summary(report.results.filter(r=>band(r.rating)===b))]));
  report.total=summary(report.results);
  const tmp=url("judge-"+process.pid+".tmp");
  writeFileSync(tmp,JSON.stringify(report,null,2));
  renameSync(tmp,url(output));
}
for(const [i,r] of report.results.entries())assert.equal(r.job,digest(initial.runs[i]));
let last=Date.now();
for(;;){
  const source=load();
  assert.equal(source.created,initial.created);
  for(const job of source.runs.slice(report.results.length)) {
    report.results.push(judge(job));
    save();
    last=Date.now();
    console.log("Checked",report.results.length,"/",subset?.length??tasks.length);
  }
  if(source.complete)break;
  if(Date.now()-last>390000)throw Error("No new generation. Resume with --follow --resume.");
  await sleep(2500);
}
report.complete=true;
save();
console.table(report.byRating);
console.log(report.total);
