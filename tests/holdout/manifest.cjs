const assert=require("node:assert/strict");
const {createHash}=require("node:crypto");
const tasks=require("./tasks.json");
const digest=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const dataset=digest(tasks);
const version="cf50-v1";
const extended=process.argv.includes("--solver8192");
const trace=process.argv.includes("--solver-trace");
const compact=process.argv.includes("--solver-compact");
const limited=process.argv.includes("--solver-thinking-1024");
const thinking=limited||process.argv.includes("--solver-thinking");
assert.ok(!limited || !process.argv.includes("--solver-thinking"));
assert.ok([trace,compact,extended,thinking].filter(Boolean).length<=1);
const batch=version+(extended?"-8192":trace?"-trace":compact?"-compact":limited?"-thinking-1024":thinking?"-thinking":"");
const promptVersion=compact?"assist-compact-v1":"assist-v1";
const tokens=extended?8192:4096;
const bands=[800,1100,1400,1700,2000];
const band=r=>bands.find(b=>r>=b && r<=b+200);
function verify(catalog) {
  assert.equal(dataset,"6647e24d7ba26348da55a703a536b351aa1069fe317269c87a180365f2dfa4dc","Changed holdout; version and audit it first");
  const blocked=new Set(["4A", ...require("../../mcp/codeforces-cases.json").map(p=>p.contest+p.index)]);
  const families=new Set();
  const texts=require("../assist-dev.json").filter(t=>!t.expectedError).map(t=>t.statement.description);
  const grams=text=>{
    const tokens=text.toLowerCase().match(/[a-z]+/g);
    return new Set(tokens.slice(2).map((_,i)=>tokens.slice(i,i+3).join(" ")));
  };
  for (const {id,rating,statement} of tasks) {
    assert.match(id,/^\d+[A-Z]\d?$/);
    const family=id.replace(/\d$/,"");
    assert.ok(!blocked.has(id) && !families.has(family),id);
    families.add(family);
    assert.deepEqual(Object.keys(statement).sort(),["description","examples","input","output"]);
    assert.ok(statement.examples.length && !JSON.stringify(statement).includes("Codeforces"));
    const a=grams(statement.description);
    for (const text of texts) {
      const b=grams(text);
      const overlap=[...a].filter(g=>b.has(g)).length;
      assert.ok(overlap/(a.size+b.size-overlap)<0.65,"Near duplicate "+id);
    }
    texts.push(statement.description);
    if(catalog) {
      const p=catalog.result.problems.find(x=>x.contestId+x.index===id);
      assert.equal(p?.rating,rating,id);
      assert.ok(!p.tags.includes("interactive"));
    }
  }
  assert.equal(tasks.length,50);
  for(const b of bands) assert.equal(tasks.filter(t=>band(t.rating)===b).length,10);
}
if(require.main===module){
  verify(process.argv.includes("--catalog")?require("../../build/holdout-catalog.json"):null);
  console.log(version,dataset,"50 tasks verified");
}
module.exports={tasks,version,dataset,digest,verify,bands,band,batch,tokens,trace,compact,promptVersion,thinking,limited};
