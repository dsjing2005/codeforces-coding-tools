import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import manifest from "./manifest.cjs";
import {suite,verify,seed} from "./cases.mjs";

const {tasks,version,band,bands,digest,dataset}=manifest;
const testsHash=verify();
assert.equal(testsHash,"1dd88fadb5262d633575dece8ce01cf7533ea2c9e48a41eae15fc12613dc2895");
for(const [i,t] of tasks.entries()){
  assert.equal(band(t.rating),bands[Math.floor(i/10)]);
  const checks=suite(t);
  assert.deepEqual(checks.map(c=>c.kind),["sample","boundary",...Array(16).fill("random")]);
  for(const c of checks){
    assert.ok(c.input.trim() && c.expected.trim());
    if(t.id==="580C"){
      const [n,m]=c.input.split("\n")[0].split(" ").map(Number);
      assert.ok(m>=1 && m<=n);
    }
  }
}
console.log("PASS 50 statements, 5 bands, 100 known answers and 800 deterministic small cases");

const url=ext=>new URL("../../build/"+manifest.batch+ext,import.meta.url);
const load=ext=>JSON.parse(readFileSync(url(ext),"utf8"));
if(process.argv.includes("--results")){
  const real=load("-real.json"), report=load("-judge-r2.json");
  assert.ok(real.complete && report.complete);
  assert.equal(report.testsHash,testsHash);
  assert.equal(report.seed,seed);
  assert.equal(real.config.dataset,dataset);
  assert.equal(real.config.kind,"real");
  assert.deepEqual(real.config,report.config);
  assert.equal(real.created,report.origin);
  assert.equal(report.officialVerdict,null);
  assert.equal(report.results.length,50);
  assert.equal(real.runs.length,50);
  for(const [i,r] of report.results.entries()){
    const job=real.runs[i],task=tasks[(i%5)*10+Math.floor(i/5)];
    assert.equal(r.id,task.id);
    assert.equal(job.problem,task.id);
    assert.equal(r.rating,task.rating);
    assert.equal(job.statement,digest(task.statement));
    assert.equal(r.job,digest(job));
    assert.equal(job.prompt,manifest.promptVersion);
    assert.deepEqual(job.params,{context:16384,enable_thinking:manifest.thinking,max_tokens:manifest.tokens,seed:42,temperature:0,timeout:240,
      ...(manifest.limited?{reasoning_budget:1024}:{})});
    if(manifest.thinking){
      assert.ok(job.metrics.reasoning_content_bytes>0 || job.metrics.reasoning_tokens>0);
      assert.ok(Object.entries(job.metrics).every(([k,v])=>k==="finish" || Number.isFinite(v)));
    }
    assert.equal(r.generated,job.state==="done" && !!job.code);
    assert.equal(r.compiled,!!r.checks.sample);
    assert.equal(r.status==="passed",r.checks.sample?.passed===1 &&
      r.checks.boundary?.passed===1 && r.checks.random?.passed===16);
    if(r.firstFailure){
      const f=r.firstFailure,c=suite(task)[f.index];
      assert.deepEqual([f.kind,f.input,f.expected],[c.kind,c.input,c.expected]);
    }
  }
  for(const [key,summary] of Object.entries({...report.byRating,all:report.total})){
    const rows=report.results.filter(r=>key==="all"||band(r.rating)===parseInt(key));
    assert.equal(rows.length,key==="all"?50:10);
    assert.equal(summary.attempts,rows.length);
    assert.equal(summary.passed,rows.filter(r=>r.status==="passed").length);
    assert.equal(summary.passed+Object.values(summary.failures).reduce((a,b)=>a+b,0),rows.length);
  }
  console.log("PASS 50 first attempts, configuration, hashes, counterexamples and denominators");
}
if(process.argv.includes("--browser")){
  const {chromium}=createRequire(new URL("../../mcp/package.json",import.meta.url))("playwright");
  const browser=await chromium.launch({channel:"msedge",headless:true});
  try{
    for(const width of [375,1366]){
      const page=await browser.newPage({viewport:{width,height:800}});
      const errors=[];
      page.on("pageerror",error=>errors.push(error));
      page.on("request",request=>{if(!request.url().startsWith("file:"))errors.push(request.url());});
      await page.goto(url(".html").href);
      const rows=page.locator("details:visible");
      const total=await rows.count();
      assert.ok(total>0);
      if(process.argv.includes("--results"))assert.equal(total,50);
      await page.getByLabel("选择难度").selectOption("800");
      assert.equal(await rows.count(),await page.locator('details[data-band="800"]').count());
      await page.getByLabel("选择结果").selectOption("wrong-answer");
      assert.equal(await rows.count(),await page.locator('details[data-band="800"][data-status="wrong-answer"]').count());
      await page.getByRole("button",{name:"重置筛选"}).press("Enter");
      assert.equal(await rows.count(),total);
      assert.equal(await page.locator("#num").textContent(),total+" 题");
      await page.getByLabel("选择结果").selectOption("wrong-answer");
      if(await rows.count()){
        await rows.first().locator("summary").press("Enter");
        assert.equal(await page.locator("details[open] pre:visible").count(),3);
      }
      if(manifest.thinking){
        await page.getByLabel("选择结果").selectOption("truncated");
        if(await rows.count()){
          await rows.first().locator("summary").press("Enter");
          const detail=await rows.first().locator("section").innerText();
          assert.match(detail,/推理 \d+ 字节/);
          assert.match(detail,/独立思考耗时/);
          assert.ok(!detail.includes("reasoning_content"));
        }
      }
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.deepEqual(errors,[]);
      await page.close();
    }
    console.log("PASS offline Edge report at 375 and 1366 px, filters, keyboard, counterexamples");
  }finally{await browser.close();}
}
