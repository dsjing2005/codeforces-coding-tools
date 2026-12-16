import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {solver} from "./solver.mjs";
import {validation,seed} from "./validation.mjs";
import manifest from "../holdout/manifest.cjs";
import dev from "../assist-dev.json" with {type:"json"};
import mcp from "../../mcp/codeforces-cases.json" with {type:"json"};
import {config} from "../judge/runner.mjs";
const {digest}=manifest;
const out=name=>new URL("../../build/lora-"+name,import.meta.url);
const read=url=>JSON.parse(readFileSync(url,"utf8"));
export function checkSplit(train,test){
  const groups=new Set(dev.map(t=>t.group));
  const family=id=>id.replace(/\d$/,"");
  const ids=new Set(["4A",...manifest.tasks.map(t=>family(t.id)),...mcp.map(t=>family(t.contest+t.index))]);
  const texts=[];
  function add(group,statement){
    assert.ok(group&&!groups.has(group),"Overlapping group "+group);
    groups.add(group);
    const words=statement.description.toLowerCase().match(/[a-z0-9]+/g);
    assert.ok(words.length>=3);
    const tri=new Set(words.slice(2).map((_,i)=>words.slice(i,i+3).join(" ")));
    for(const prior of texts){
      const same=[...tri].filter(t=>prior.has(t)).length;
      assert.ok(same/(tri.size+prior.size-same)<0.65,"Near duplicate "+group);
    }
    texts.push(tri);
  }
  for(const t of manifest.tasks)add("cf-"+t.id,t.statement);
  for(const t of dev.filter(t=>!t.expectedError))add("dev-"+t.group,t.statement);
  for(const t of train)add(t.group,t.statement);
  for(const t of test){
    assert.ok(!ids.has(family(t.id)),"Overlapping ID "+t.id);
    ids.add(family(t.id));
    add(t.family,t.statement);
  }
}
export function prepare(catalog){
  manifest.verify();
  const test=validation();
  assert.equal(digest(solver),"50def431978c099d26132a64072afe34a41e38cf3f72eb8bc4c23f94e037068f");
  assert.equal(digest(test),"a5d8f59f45f69fce6c53015cfc3bbea79312e0cf3644c011e4503274c7ce05c7");
  checkSplit(solver,test);
  for(const b of manifest.bands)assert.equal(test.filter(t=>manifest.band(t.rating)===b).length,2);
  if(catalog)for(const t of test){
    const p=catalog.result.problems.find(p=>p.contestId+p.index===t.id);
    assert.equal(t.rating,p?.rating,t.id);
    assert.ok(!p.tags.includes("interactive"));
  }
  const verified=read(out("verified.json"));
  assert.deepEqual(verified.engine,config);
  assert.equal(verified.version,"original-v2");
  assert.deepEqual(verified.results,solver.map(t=>({group:t.group,taskHash:digest(t),passed:t.cases.length})));
  const material=({description,input,output,examples})=>({statement:{description,input,output,examples}});
  const rows=solver.map(t=>{
    assert.equal(t.origin,"project-original-v1");
    return {source:t.origin,group:t.group,input:material(t.statement),target:t.target};
  });
  const inputs=test.map(t=>material(t.statement));
  const report={version:"readiness-v2",seed,solver:{count:rows.length,digest:digest(rows),
    verifiedInstances:solver.reduce((s,t)=>s+t.cases.length,0),source:"project-original-v1"},
    validation:{count:inputs.length,digest:digest(test),catalogChecked:Boolean(catalog),
      checks:test.reduce((s,t)=>s+t.cases.length,0),
      mapping:test.map((t,i)=>({id:t.id,family:t.family,rating:t.rating,inputHash:digest(inputs[i])}))},
    coach:{approved:0,exported:0},training:false};
  mkdirSync(new URL("../../build/",import.meta.url),{recursive:true});
  const jsonl=list=>list.map(x=>JSON.stringify(x)).join("\n")+"\n";
  writeFileSync(out("solver-candidates.jsonl"),jsonl(rows));
  writeFileSync(out("validation-inputs.jsonl"),jsonl(inputs));
  writeFileSync(out("manifest.json"),JSON.stringify(report,null,2));
  return report;
}
if(import.meta.main){
  const catalog=process.argv.includes("--catalog")?read(new URL("../../build/holdout-catalog.json",import.meta.url)):null;
  const r=prepare(catalog);
  console.log("PASS",r.solver.count,"candidates,",r.solver.verifiedInstances,"exhaustive cases,",r.validation.count,
    "validation tasks,",r.validation.checks,"checks, Coach export disabled");
}
