import {readFileSync,writeFileSync,renameSync} from "node:fs";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {config,compile,run} from "./runner.mjs";
import {groups,seed,suite,verifyReferences} from "./cases.mjs";

const read=file=>JSON.parse(readFileSync(new URL(file,import.meta.url),"utf8"));
const hash=value=>createHash("sha256").update(value).digest("hex");
const entries=read("../assist-dev.json");
const baseline=read("../../build/assist-real.json");
assert.equal(baseline.kind,"real","Mock reports are not eligible");
assert.equal(baseline.dataset,hash(JSON.stringify([entries,read("../coach-dev.json")])),"Dataset changed, regenerate baseline");
assert.deepEqual(entries.filter(c=>!c.expectedError).map(c=>c.group),groups);
verifyReferences();
const report={version:"wasm-dev-v1",created:new Date().toISOString(),node:process.version,config,seed,
  generatorHash:hash(readFileSync(new URL("cases.mjs",import.meta.url))),
  dataset:baseline.dataset,origin:baseline.created,model:baseline.model,
  scope:"development only",officialVerdict:null,results:[]};
const out=new URL("../../build/judge-real.json",import.meta.url);
const temp=new URL("../../build/judge-real."+process.pid+".tmp",import.meta.url);
function save() {
  writeFileSync(temp,JSON.stringify(report,null,2));
  renameSync(temp,out);
}
function check(entry) {
  const {group}=entry;
  const jobs=baseline.runs.filter(r=>r.group===group && r.role==="solver");
  const job=jobs[0];
  if(jobs.length!==1 || job.state!=="done" || job.stale || !job.result?.code)
    return {group,status:"not-generated"};
  const code=job.result.code;
  const result={group,version:job.version,sourceHash:hash(code),inputFingerprint:job.fingerprint,
    status:"ok",checks:{},stress:[],slowestMs:0};
  const binary=compile(code);
  result.compileMs=binary.ms;
  if(binary.status!=="ok") return {...result,status:binary.status,message:binary.message};
  result.wasmHash=hash(binary.data);
  const trace=createHash("sha256");
  let index=0;
  for(const {kind,input,expected} of suite(entry)) {
    const trial=run(binary.data,input);
    trace.update(JSON.stringify([kind,input,expected,trial.status,trial.stdout]));
    if(kind==="stress") result.stress.push({index,inputHash:hash(input),expected,actual:trial.stdout});
    const stats=result.checks[kind]??={passed:0,attempted:0};
    stats.attempted++;
    result.slowestMs=Math.max(result.slowestMs,trial.ms);
    if(trial.status!=="ok" || trial.stdout!==expected) {
      result.status=trial.status==="ok"?"wrong-answer":trial.status;
      result.failure={index,kind,inputHash:hash(input),input:input.length<=4096?input:undefined,
        expected,actual:trial.stdout,ms:trial.ms};
      break;
    }
    stats.passed++;
    index++;
  }
  result.traceHash=trace.digest("hex");
  return result;
}
for(const group of groups) {
  const result=check(entries.find(e=>e.group===group));
  report.results.push(result);
  console.log(group,result.status,result.checks,result.message||"");
  save();
}
report.complete=true;
report.passed=report.results.filter(r=>r.status==="ok").length;
const checks=report.results.flatMap(r=>Object.values(r.checks||{}));
report.trials={attempted:checks.reduce((n,c)=>n+c.attempted,0),passed:checks.reduce((n,c)=>n+c.passed,0)};
save();
console.log("Local development suites:",report.passed,"/",groups.length,". No official verdict.");
if(report.passed!==groups.length) process.exitCode=1;
