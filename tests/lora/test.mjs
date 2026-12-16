import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import manifest from "../holdout/manifest.cjs";
import {checkCoach} from "./coach.mjs";
import {checkSplit} from "./prepare.mjs";
import {solver} from "./solver.mjs";
import {validation} from "./validation.mjs";
import {score} from "./score.mjs";
const read=name=>readFileSync(new URL("../../build/lora-"+name,import.meta.url),"utf8");
const jsonl=name=>read(name).trim().split("\n").map(line=>JSON.parse(line));
const report=JSON.parse(read("manifest.json"));
const candidates=jsonl("solver-candidates.jsonl"),inputs=jsonl("validation-inputs.jsonl");
const held=validation();
assert.deepEqual(held,validation());
assert.equal(manifest.digest(held),report.validation.digest);
assert.equal(manifest.digest(candidates),report.solver.digest);
assert.equal(inputs.length,10);
assert.equal(candidates.length,12);
assert.equal(report.solver.verifiedInstances,1602);
assert.equal(report.validation.checks,244);
assert.deepEqual(report.coach,{approved:0,exported:0});
for(const [i,input] of inputs.entries()){
  assert.deepEqual(input,{statement:held[i].statement});
  assert.equal(manifest.digest(input),report.validation.mapping[i].inputHash);
  assert.deepEqual(Object.keys(input.statement).sort(),["description","examples","input","output"]);
}
for(const [i,row] of candidates.entries()){
  assert.deepEqual(row.input,{statement:solver[i].statement});
  assert.deepEqual(row.target,solver[i].target);
  assert.deepEqual(Object.keys(row.target).sort(),["algorithm","boundaries","code","missing","observation","proof","space","time"]);
  assert.equal(row.target.missing,"");
  for(const [key,text] of Object.entries(row.target))if(key!=="missing")assert.ok(text.trim()&&Buffer.byteLength(text)<=24000);
}
for(const patch of [{id:"4A"},{id:"71A1"},{family:solver[0].group},{statement:solver[0].statement}]){
  assert.throws(()=>checkSplit(solver,[{...held[0],...patch}]));
}
console.log("PASS split, deterministic cases, hashes, Solver fields and validation whitelist");

// Synthetic data only. Approval flags exercise the contract and are never persisted.
const example={asOf:50,firstAC:30,evidence:[
  {ref:"R1",text:"初始上界太小",at:40},{ref:"C1",text:"double hi=1;",at:20}],
  decision:{status:"diagnosis",summary:"检查右端点是否能覆盖可行解",skillKey:"binary_search_float_bounds",
    evidenceRefs:["R1","C1"],skillEvidenceRefs:["R1"]}};
const approval=x=>({confirmed:true,redacted:true,reconstructed:true,digest:manifest.digest(x)});
checkCoach(example,approval(example));
for(const k of ["redacted","reconstructed","confirmed","digest"])
  assert.throws(()=>checkCoach(example,{...approval(example),[k]:false}));
for(const change of [
  x=>x.perception={},x=>x.evidence[0].at=51,x=>x.evidence[1].at=31,
  x=>x.evidence[0].text="private@example.com",x=>x.evidence[0].ref="C1",
  x=>x.decision.evidenceRefs.push("C9"),x=>x.decision.skillEvidenceRefs=["S1"],
  x=>x.decision.evidenceRefs=["C1"],x=>x.decision.status="insufficient",
  x=>x.evidence.push(...[1,2,3].map(i=>({at:40+i,text:"回答",ref:"A"+i})))
]){
  const bad=structuredClone(example);change(bad);
  assert.throws(()=>checkCoach(bad,approval(bad)));
}
console.log("PASS synthetic Coach rejection checks, no access to private data");

// Check evaluation plumbing without generating any predictions or saving scores.
const mock={dataset:report.validation.digest,modelHash:"0".repeat(64),
  runs:inputs.map(x=>({inputHash:manifest.digest(x),code:null}))};
const rejected=score(mock);
assert.equal(rejected.attempts,10);
assert.equal(rejected.passed,0);
assert.throws(()=>score({...mock,runs:mock.runs.slice(1)}));
assert.throws(()=>score({...mock,runs:mock.runs.slice().reverse()}));
assert.throws(()=>score({...mock,dataset:"changed"}));
mock.runs[0].code="#include <iostream>\nint main(){std::cout << -1;}";
assert.equal(score(mock).results[0].status,"wrong-answer");
console.log("PASS scoring denominator, input order, changed dataset and deliberately wrong program");
