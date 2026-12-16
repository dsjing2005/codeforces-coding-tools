// Read metadata only. No model loading, network, package installation or training.
import {openSync,closeSync,readSync,statSync,writeFileSync,mkdirSync} from "node:fs";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import assert from "node:assert/strict";
const file=new URL("../../data/models/Qwen3.5-4B-Q4_K_M.gguf",import.meta.url);
const data=Buffer.alloc(16*1024*1024);
const fd=openSync(file,"r");
try{assert.equal(readSync(fd,data),data.length);}finally{closeSync(fd);}
let pos=0;
function take(n){
  assert.ok(Number.isSafeInteger(n)&&n>=0&&pos+n<=data.length,"GGUF header exceeds inspection limit");
  pos+=n;
  return data.subarray(pos-n,pos);
}
const u32=()=>take(4).readUInt32LE(),u64=()=>Number(take(8).readBigUInt64LE());
const str=()=>take(u64()).toString("utf8");
assert.equal(take(4).toString(),"GGUF");
assert.equal(u32(),3);
const tensors=u64(),count=u64(),metadata={};
function value(type){
  if(type===8)return str();
  if(type===9){
    const t=u32(),n=u64();
    assert.ok(n<=1e6 && t!==9);
    for(let i=0;i<n;i++)value(t);
    return {length:n};
  }
  const size=[1,1,2,2,4,4,4,1,0,0,8,8,8][type];
  assert.ok(size);
  const b=take(size);
  if(type===6)return b.readFloatLE();
  if(type===12)return b.readDoubleLE();
  return size===8?Number(b.readBigUInt64LE()):b.readUIntLE(0,size);
}
for(let j=0;j<count;j++){
  const key=str(),v=value(u32());
  if(key==="tokenizer.chat_template"&&typeof v==="string")
    metadata.template={sha256:createHash("sha256").update(v).digest("hex"),thinkingSwitch:v.includes("enable_thinking")};
  else if(/^(general\.(architecture|name|file_type|size_label)|tokenizer\.ggml\.(model|tokens)|\w+\.(block_count|embedding_length|context_length))$/.test(key)) metadata[key]=v;
}
let elements=0;
const types={};
for(let j=0;j<tensors;j++){
  str();
  const dims=u32();
  assert.ok(dims>0 && dims<=4);
  let n=1;
  for(let i=0;i<dims;i++)n*=u64();
  elements+=n;
  const t=u32();
  types[t]=(types[t]??0)+n;
  u64();
}
function query(cmd,args){
  const result=spawnSync(cmd,args,{encoding:"utf8",windowsHide:true,timeout:15000});
  return result.status===0?result.stdout.trim():null;
}
const gpu=query("nvidia-smi",["--query-gpu=name,memory.total,memory.free,driver_version,compute_cap","--format=csv,noheader,nounits"]);
const packages=query("python",["-c",`import sys,json,importlib.metadata as m
v={p.name.lower():p.version for p in m.distributions() if p.name}
print(json.dumps(dict(python=sys.version.split()[0],packages={k:v.get(k) for k in ['torch','transformers','accelerate','peft','bitsandbytes','trl','datasets','safetensors']})))`]);
const report={date:new Date().toISOString(),gpu:gpu?.split(/\r?\n/).map(line=>{
  const [name,total,free,driver,capability]=line.split(/,\s*/);
  return {name,totalMiB:Number(total),freeMiB:Number(free),driver,capability};
})??null,environment:packages?JSON.parse(packages):null,
  gguf:{metadata,tensors,elements,types,bytes:statSync(file).size},
  idealWeightsMiB:Object.fromEntries([4,8,16].map(bits=>[bits,Math.ceil(elements*bits/8/2**20)])),
  measuredTrainingPeakMiB:null,trainingStarted:false};
mkdirSync(new URL("../../build/",import.meta.url),{recursive:true});
writeFileSync(new URL("../../build/lora-preflight.json",import.meta.url),JSON.stringify(report,null,2));
console.log(report);
