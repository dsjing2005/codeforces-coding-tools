const assert = require("node:assert/strict");
const {setTimeout:sleep} = require("node:timers/promises");
const code = "#include <iostream>\nint main(){return 0;/*"+"x".repeat(3000)+"*/}";
const solution = {missing:"",observation:"模拟观察",algorithm:"模拟步骤",proof:"模拟论证",
  time:"O(1)",space:"O(1)",code,boundaries:"模拟预期"};
const hint = {missing:"",hint:"检查输入的最小取值。",question:"最小值是否满足条件？"};
const requests=[];
async function reply(body,material,response,json) {
  const solver = body.max_tokens===4096;
  assert.equal(body.temperature,0);
  assert.equal(body.seed,42);
  assert.equal(body.max_tokens,solver?4096:384);
  assert.deepEqual(Object.keys(material.statement).filter(k=>!["time-limit","memory-limit"].includes(k)).sort(),
    ["description","examples","input","output"]);
  for (const sample of material.statement.examples) assert.deepEqual(Object.keys(sample).sort(),["input","output"]);
  assert.deepEqual(Object.keys(material).sort(),material.progress?["progress","statement"]:["statement"]);
  assert.ok(!solver || !material.progress);
  assert.equal(body.response_format.schema.required.includes("code"),solver);
  requests.push({solver,material});
  const test = material.progress || material.statement.description;
  if (test==="slow") await sleep(1800);
  if (test==="timeout") await sleep(63000);
  if(test==="truncated-solver" && body.chat_template_kwargs.enable_thinking)
    return json(response,200,{timings:{predicted_ms:120},usage:{completion_tokens_details:{reasoning_tokens:4}},
      choices:[{finish_reason:"length",message:{content:"",reasoning_content:"synthetic-secret"}}]});
  if (test==="truncated-solver") return json(response,200,{choices:[{finish_reason:"length",
    message:{content:'{"algorithm":"escaped \\"key\\"","boundaries":"'+ "synthetic-secret".repeat(100)}}]});
  const result = test==="leak" ? {...hint,hint:"int main(){}"} :
    test==="no-code" ? {...solution,code:""} : test==="wrong-type" ? {...hint,hint:1} : solver?solution:hint;
  return json(response,200,{usage:{prompt_tokens:10,completion_tokens:12},
    choices:[{finish_reason:test==="cut"?"length":"stop",message:{content:test==="blank"?"":JSON.stringify(result)}}]});
}
function coach(c,material) {
  // Deliberately inject a nonexistent reference through the real review validator.
  const ref=c.inject || (material.truth.submissions.hasComparableDiff?"C1":"R1");
  return c.expected==="insufficient" && !c.inject ? {status:"insufficient",summary:"模拟材料不足"} :
    {status:"diagnosis",topic:c.skill?"binary search":"implementation",issueKey:"implementation",
     skillKey:c.skill||"",skillReason:"合成测试依据",skillEvidenceRefs:[ref],practice:"人工示例",evidenceRefs:[ref]};
}
module.exports={reply,requests,solution,hint,coach};
