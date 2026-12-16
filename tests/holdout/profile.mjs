import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import manifest from "./manifest.cjs";
import {verify} from "./cases.mjs";

const {version,digest}=manifest;
const file=name=>new URL("../../build/"+version+"-"+name,import.meta.url);
const read=name=>JSON.parse(readFileSync(file(name),"utf8"));
const base=read("real.json");
const fields=["algorithm","boundaries","observation","proof","time","space","missing","code","unknown"];
const hash=verify();
const lines=["# Solver 截断复测","",
  "原提示词仅复跑首轮截断题。精简版跑全部题，表中仅列原先或本次截断的题。复测独立统计，不替换首次结果。","",
  "重复率为整个 JSON 中已在更早位置出现的 32 字节滑动窗口占比，含重叠窗口。字段长度计转义后的 UTF-8 字节。正常结束时末字段不表示故障。",""];
for(const mode of ["trace","compact"]){
  const batch=read(mode+"-real.json"), judge=read(mode+"-judge-r2.json");
  const old=base.runs.filter(r=>mode==="compact"||r.metrics.finish==="length");
  assert.ok(batch.complete && judge.complete);
  assert.equal(batch.config.baseline,digest(base));
  assert.deepEqual(batch.config,judge.config);
  assert.equal(judge.testsHash,hash);
  assert.equal(batch.runs.length,old.length);
  assert.equal(judge.results.length,old.length);
  lines.push(mode==="trace"?"## 原版复测":"## 精简版","",
    "| 题号 | 本次结果 | 末字段 | 解析位置 | 末字段字节 | 总字节 | 重复率 |",
    "| --- | --- | --- | --- | ---: | ---: | ---: |");
  for(const [i,r] of batch.runs.entries()){
    const row=judge.results[i],p=r.metrics.profile;
    assert.equal(row.id,old[i].problem);
    assert.equal(row.job,digest(r));
    assert.deepEqual(r.params,old[i].params);
    assert.equal(r.statement,old[i].statement);
    assert.equal(r.fingerprint===old[i].fingerprint,mode==="trace");
    if(p){
      assert.ok(fields.includes(p.last));
      assert.equal(p.windows,Math.max(0,p.bytes-31));
      assert.ok(p.duplicateWindows>=0 && p.duplicateWindows<=p.windows);
      assert.ok(Object.keys(p.sizes??{}).every(f=>fields.includes(f)));
      if(r.state==="done")assert.equal(p.stage,"closed");
    }
    if(r.metrics.finish==="length"){
      assert.equal(r.code,null);
      assert.ok(p);
    }else if(old[i].metrics.finish!=="length")continue;
    const pct=p?.windows?(100*p.duplicateWindows/p.windows).toFixed(1)+"%":"—";
    lines.push("| "+[r.problem,row.status,p?.last??"—",p?.stage??"—",p?.sizes?.[p.last]??"—",p?.bytes??"—",pct].join(" | ")+" |");
  }
  lines.push("","生成记录 SHA-256　"+digest(batch),"");
}
writeFileSync(file("profiles.md"),lines.join("\n"));
console.log("PASS field profiles, first attempts and matching inputs");
