const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const assert=require("node:assert/strict");
const {tasks,version,dataset,digest,verify,batch,tokens,trace,compact,promptVersion,thinking,limited}=require("./manifest.cjs");

module.exports=async function generate({root,api,waitFor,binary}){
  verify();
  const file=path.join(root,"build",batch+"-real.json");
  const hash=async p=>{
    const h=crypto.createHash("sha256");
    for await(const chunk of fs.createReadStream(p)) h.update(chunk);
    return h.digest("hex");
  };
  const config={dataset,version,kind:"real",model:"Qwen3.5-4B-Q4_K_M.gguf",
    binary:await hash(binary),weights:await hash(path.join(root,"data/models/Qwen3.5-4B-Q4_K_M.gguf")),
    server:await hash(path.join(root,"tools/llama.cpp/llama-server.exe"))};
  const baseline=batch!==version?JSON.parse(fs.readFileSync(path.join(root,"build",version+"-real.json"),"utf8")):null;
  if(baseline){
    assert.ok(baseline.complete && baseline.runs.length===tasks.length);
    assert.deepEqual({...config,binary:baseline.config.binary},baseline.config);
    config.baseline=digest(baseline);
  }
  const report=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,"utf8")):
    {config,created:new Date().toISOString(),runs:[],complete:false};
  assert.deepEqual(report.config,config,"Configuration changed. Archive the previous report before restarting.");
  // Round robin across bands. A failed generation counts as an attempt; never cherry-pick retries.
  const order=tasks.map((_,i)=>i).filter(i=>!trace||baseline.runs[i].metrics.finish==="length");
  assert.ok(order.length);
  for(const [i,index] of order.entries()){
    const {id,statement}=tasks[(index%5)*10+Math.floor(index/5)];
    if(i<report.runs.length){assert.equal(report.runs[i].problem,id);continue;}
    const ticket=await api("/api/assist",{id:"1",position:1,role:"solver",level:0,
      key:crypto.randomUUID(),manual:statement},202);
    const r=await waitFor(async()=> (await api("/api/assist?id=1&position=1")).runs.find(x=>
      x.id===ticket.id && ["done","failed"].includes(x.state)),id,330000);
    const {state,error,version:prompt,metrics,params,ms,fingerprint}=r;
    assert.equal(params.max_tokens,tokens,"Use the matching build for this run");
    assert.equal(params.enable_thinking,thinking);
    assert.equal(params.reasoning_budget,limited?1024:undefined);
    if(thinking && i===0)assert.ok(metrics.reasoning_content_bytes>0 || metrics.reasoning_tokens>0,
      "Thinking not confirmed. Inspect server/template compatibility before continuing.");
    assert.equal(prompt,promptVersion);
    if((trace||compact) && metrics.finish==="length")assert.ok(metrics.profile,"Missing diagnostic profile");
    if(baseline){
      const old=baseline.runs[index];
      assert.equal(old.problem,id);
      assert.equal(old.statement,digest(statement));
      assert.equal(old.prompt,"assist-v1");
      assert.ok(fingerprint && (compact?fingerprint!==old.fingerprint:fingerprint===old.fingerprint),"Check input: "+id);
      const {reasoning_budget,...rest}=params;
      assert.deepEqual({...rest,max_tokens:4096,enable_thinking:false},old.params);
    }
    const code=state==="done" && !r.stale?r.result?.code:null;
    report.runs.push({problem:id,statement:digest(statement),state,error,prompt,metrics,params,ms,fingerprint,code});
    report.complete=report.runs.length===order.length;
    fs.writeFileSync(file+".tmp",JSON.stringify(report,null,2));
    fs.renameSync(file+".tmp",file);
    console.log((i+1)+"/"+order.length,id,ms+"ms",metrics.finish,metrics.profile?.last??"");
  }
};
