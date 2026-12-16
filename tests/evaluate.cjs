// All work runs against the disposable practice database supplied by review-model-flow.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const cases = require("./assist-dev.json");
const coaches = require("./coach-dev.json");
module.exports = async function evaluate({real,root,api,sql,escaped,waitFor,submit,review}) {
  const kind = real ? "real" : "mock";
  const output = path.join(root,"build","assist-"+kind+".json");
  const report = {kind,split:"development-v2",assistSeed:42,created:new Date().toISOString(),
    coachConfig:{seed:null,temperature:0,max_tokens:720,protocol:"existing review baseline"},
    dataset:crypto.createHash("sha256").update(JSON.stringify([cases,coaches])).digest("hex"),
    model:real?"Qwen3.5-4B-Q4_K_M.gguf":"fixture",context:16384,reasoning:"off",slots:1,gpuLayers:99,
    algorithmCorrectness:"未测",passRate:"未测",semanticQuality:"待人工核对",runs:[],coach:[]};
  function save() {
    const solver = report.runs.filter(r=>r.role==="solver");
    const generated = solver.filter(r=>!r.expectedError);
    const valid = generated.filter(r=>r.state==="done").length;
    const assessed=report.coach.filter(c=>!c.skipped);
    const matches=field=>[assessed.filter(c=>c[field]===true).length,assessed.filter(c=>typeof c[field]==="boolean").length];
    report.coachChecks={decision:matches("decisionMatch"),evidence:matches("evidenceValid"),skill:matches("skillMatch")};
    report.summary={requests:solver.length,valid,positiveCases:generated.length,
      modelReplies:solver.filter(r=>r.metrics.finish).length,
      codeCompleteRate:generated.length?valid/generated.length:null,
      expectedRejections:solver.filter(r=>r.expectedError && r.error?.includes(r.expectedError)).length,
      failures:solver.filter(r=>r.error).map(r=>[r.group,r.error])};
    fs.writeFileSync(output,JSON.stringify(report,null,2));
  }
  for (const entry of cases) {
    for (const level of entry===cases[0] ? [1,2,3,0] : [0]) {
      const role=level?"hint":"solver";
      const {id}=await api("/api/assist",{id:"1",position:1,level,role,key:crypto.randomUUID(),manual:entry.statement},202);
      const run=await waitFor(async()=> (await api("/api/assist?id=1&position=1")).runs.find(r=>
        r.id===id && ["done","failed"].includes(r.state)),role,330000);
      const record={...run,result:run.stale?null:run.result,group:entry.group,expectedError:entry.expectedError,
        checks:level?undefined:entry.checks,stress:entry.stress};
      if (level) record.leakage={codePattern:run.state==="done"?/#include|int main|std::/.test(JSON.stringify(run.result)):null,meaning:"人工复核"};
      if (real && entry.group==="cf-4a-dev" && !level) {
        // Check claimed boundary text only. Never execute or infer acceptance from it.
        const text=record.result?.boundaries||"";
        record.claims={twoNo:/\b2\b[^0-9]{0,20}\bNO\b/i.test(text),fourYes:/\b4\b[^0-9]{0,20}\bYES\b/i.test(text)};
      }
      report.runs.push(record);
      save();
      console.log(kind,entry.group,level,run.state,run.ms,run.metrics,run.error||"");
    }
  }
  for (const [i,c] of coaches.entries()) {
    if (c.inject && real) { report.coach.push({case:c.case,skipped:"仅模拟注入非法引文"});continue; }
    const session=2+Math.floor(i/4),pos=1+i%4;
    const pid=sql("SELECT problem_id FROM practice_items WHERE session_id="+session+" AND position="+pos);
    const statement=c.skill?"Find the least feasible real x in [0,100] given a monotone predicate. Absolute error 1e-6.":
      "Determine whether the supplied integer is nonnegative.";
    sql(`UPDATE problems SET title='Synthetic case',tags=ARRAY[${escaped(c.skill?"binary search":"implementation")}] WHERE id=${pid};
      INSERT INTO problem_statement_cache(problem_id,sections) VALUES(${pid},${escaped(JSON.stringify({
        description:c.description||statement,input:c.description?"n followed by n integers":c.skill?"predicate":"integer x",
        output:c.description?"sum":c.skill?"real x":"YES or NO",examples:[]}))})
      ON CONFLICT(problem_id) DO UPDATE SET sections=excluded.sections;`);
    for (const [j,[language,verdict,source]] of (c.versions||[]).entries()) {
      const sid=700000+i*10+j;
      sql(`INSERT INTO submissions(cf_submission_id,profile_id,problem_id,submitted_at,programming_language,verdict)
          VALUES(${sid},1,${pid},now(),${escaped(language)},${escaped(verdict)});`+
          (source?`INSERT INTO submission_sources(cf_submission_id,source_bytes) VALUES(${sid},convert_to(${escaped(source)},'UTF8'))`:""));
    }
    if (!real) require("./assist-fixture.cjs").coachCase=c;
    const start=Date.now();
    await submit(session,pos,c.note||"");
    const final=await waitFor(async()=>{
      const r=await review(session,pos);
      return !["queued","running"].includes(r.state)&&r;
    },"coach",190000);
    const refs=(final.result?.evidence||[]).map(x=>x.ref);
    report.coach.push({case:c.case,ms:Date.now()-start,expected:c.expected,actual:final.state,
      decisionMatch:c.expected===final.state,refs,allowed:c.refs,
      evidenceValid:final.state!=="diagnosis"?null:refs.length>0 && refs.every(r=>c.refs.includes(r?.[0])),
      expectedSkill:c.skill,skill:final.result?.skillKey,skillMatch:c.skill?final.result?.skillKey===c.skill:null,
      summary:final.result?.summary,semanticReview:"待人工核对"});
    save();
    console.log(kind,"coach",c.case,final.state);
  }
  console.log(output,report.summary);
};
