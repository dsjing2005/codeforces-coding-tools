// Three development cases only. Keep probe runs separate from CF50.
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {readFileSync,writeFileSync,renameSync,existsSync} from "node:fs";
import {join} from "node:path";
import entries from "../assist-dev.json" with {type:"json"};
import {groups,suite,verifyReferences} from "../judge/cases.mjs";
import {compile,run} from "../judge/runner.mjs";
import manifest from "./manifest.cjs";

export async function probe({root,api,waitFor,binary}){
  verifyReferences();
  const dev=entries.filter(e=>!e.expectedError);
  assert.deepEqual(dev.map(e=>e.group),groups);
  const limited=!process.argv.includes("--uncapped");
  const file=join(root,"build","thinking-dev-"+(limited?"1024":"unlimited")+".json");
  const config={dataset:manifest.digest(dev),binary:createHash("sha256").update(readFileSync(binary)).digest("hex"),
    reasoningBudget:limited?1024:null,maxTokens:4096};
  const report=existsSync(file)?JSON.parse(readFileSync(file,"utf8")):{config,results:[]};
  assert.deepEqual(report.config,config);
  for(const [i,entry] of dev.entries()){
    if(report.results[i]){
      assert.equal(report.results[i].group,entry.group);
      continue;
    }
    const ticket=await api("/api/assist",{id:"1",position:1,role:"solver",level:0,
      key:randomUUID(),manual:entry.statement},202);
    const r=await waitFor(async()=> (await api("/api/assist?id=1&position=1")).runs.find(x=>
      x.id===ticket.id && ["done","failed"].includes(x.state)),entry.group,330000);
    assert.equal(r.params.enable_thinking,true);
    assert.equal(r.params.max_tokens,4096);
    assert.equal(r.params.reasoning_budget??null,config.reasoningBudget);
    assert.equal(r.version,"assist-v1");
    const result={group:entry.group,fingerprint:r.fingerprint,metrics:r.metrics,ms:r.ms,
      status:r.metrics.finish==="length"?"truncated":"generation-error",passed:0,attempted:0};
    if(r.state==="done" && !r.stale && r.result?.code){
      result.codeHash=manifest.digest(r.result.code);
      const compiled=compile(r.result.code);
      result.status=compiled.status;
      if(compiled.status==="ok"){
        for(const test of suite(entry)){
          const trial=run(compiled.data,test.input);
          result.attempted++;
          if(trial.status!=="ok" || trial.stdout!==test.expected){
            result.status=trial.status==="ok"?"wrong-answer":trial.status;
            break;
          }
          result.passed++;
        }
      }
    }
    report.results.push(result);
    writeFileSync(file+".tmp",JSON.stringify(report,null,2));
    renameSync(file+".tmp",file);
    console.log(result.group,result.status,result.passed,result.attempted,result.ms);
  }
}
