// Score one frozen prediction per problem. Do not load or execute native code.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import {compile,run,config} from "../judge/runner.mjs";
import {validation} from "./validation.mjs";
import manifest from "../holdout/manifest.cjs";
const file=s=>new URL("../../build/lora-"+s,import.meta.url);
const read=s=>JSON.parse(readFileSync(file(s),"utf8"));
const normalize=s=>s.trim().split(/\s+/).join(" ");
export function score(submission){
  const data=read("manifest.json"),tasks=validation();
  assert.equal(manifest.digest(tasks),data.validation.digest);
  assert.equal(submission.dataset,data.validation.digest);
  assert.match(submission.modelHash,/^[a-f0-9]{64}$/);
  assert.equal(submission.runs.length,tasks.length);
  const rows=tasks.map((task,i)=>{
    const {inputHash,code}=submission.runs[i];
    assert.equal(inputHash,manifest.digest({statement:task.statement}));
    assert.ok(code===null||typeof code==="string");
    return {task,code};
  });
  const results=rows.map(({task,code})=>{
    const row={id:task.id,status:"generation-error",passed:0,attempted:0};
    if(!code?.trim()||Buffer.byteLength(code)>24000)return row;
    const binary=compile(code);
    if(binary.status!=="ok")return {...row,status:binary.status};
    for(const [input,expected] of task.cases){
      const r=run(binary.data,input);
      row.attempted++;
      if(r.status!=="ok"||normalize(r.stdout)!==normalize(expected)){
        row.status=r.status==="ok"?"wrong-answer":r.status;
        row.firstFailure=row.attempted-1;
        return row;
      }
      row.passed++;
    }
    return {...row,status:"passed"};
  });
  return {dataset:submission.dataset,modelHash:submission.modelHash,submission:manifest.digest(submission),
    engine:config,officialVerdict:null,attempts:results.length,passed:results.filter(r=>r.status==="passed").length,results};
}
if(import.meta.main){
  const result=score(read("predictions.json"));
  writeFileSync(file("score-"+result.submission+".json"),JSON.stringify(result,null,2));
  console.log("Local checks",result.passed,"/",result.attempts,result.submission);
}
