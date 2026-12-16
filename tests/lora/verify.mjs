import assert from "node:assert/strict";
import {mkdirSync,writeFileSync} from "node:fs";
import {solver} from "./solver.mjs";
import {compile,run,config} from "../judge/runner.mjs";
import manifest from "../holdout/manifest.cjs";
const report={version:"original-v2",engine:config,officialVerdict:null,results:[]};
assert.equal(solver.length,12);
for(const task of solver){
  const {group,cases,target,statement}=task;
  const binary=compile(target.code);
  assert.equal(binary.status,"ok",group+" "+binary.message);
  assert.equal(new Set(cases.map(([s])=>s)).size,cases.length);
  assert.ok([126,144].includes(cases.length));
  for(const [input,expected] of [...statement.examples.map(e=>[e.input,e.output]),...task.edges]){
    assert.equal(new Map(cases).get(input),expected,group+" "+input);
  }
  for(const [input,expected] of cases){
    const r=run(binary.data,input);
    assert.equal(r.status,"ok",group+" "+input);
    assert.equal(r.stdout,expected,group+" "+input);
  }
  report.results.push({group,taskHash:manifest.digest(task),passed:cases.length});
  console.log("PASS",group,cases.length);
}
mkdirSync(new URL("../../build/",import.meta.url),{recursive:true});
writeFileSync(new URL("../../build/lora-verified.json",import.meta.url),JSON.stringify(report,null,2));
