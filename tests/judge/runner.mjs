import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {join} from "node:path";

const cwd=fileURLToPath(new URL(".",import.meta.url));
export const config={compiler:"@live-codes/clang-wasm 0.3.0",target:"wasm32-wasi",flags:"-std=gnu++17 -O2",
  compileMs:45000,runMs:2500,guestMiB:128,outputBytes:8192};
function child(script,input,compile) {
  const args=["--permission","--wasm-num-compilation-tasks=1",
    "--wasm-max-table-size=100000","--wasm-max-mem-pages="+(compile?16384:config.guestMiB*16),
    "--max-old-space-size="+(compile?512:64)];
  if (compile) args.push("--allow-fs-read="+join(cwd,"node_modules"));
  const start=performance.now();
  const res=spawnSync(process.execPath,[...args,script],{
    input,cwd,windowsHide:true,env:{},timeout:compile?config.compileMs:config.runMs,
    killSignal:"SIGKILL",maxBuffer:compile?8*1024*1024:16384
  });
  const ms=Math.round(performance.now()-start);
  if(res.error?.code==="ETIMEDOUT") return {status:compile?"compile-timeout":"timeout",ms};
  if(res.error || res.signal || res.status===1) throw Error("Judge infrastructure: "+
    (res.error?.message || res.signal || res.stderr.toString().slice(0,500)));
  if(res.status===0) return {status:"ok",data:res.stdout,ms};
  if(compile) return {status:"compile-error",message:res.stderr.toString().slice(0,1200),ms};
  return {status:({3:"unsupported-import",4:"output-limit",5:"runtime-error"})[res.status]||"worker-error",ms};
}
export function compile(code) {
  if(typeof code!=="string" || Buffer.byteLength(code)>24000) throw Error("Invalid C++ input");
  return child("compile.mjs",code,true);
}
export function run(wasm,stdin) {
  const size=Buffer.alloc(4);
  size.writeUInt32LE(wasm.length);
  const result=child("execute.mjs",Buffer.concat([size,wasm,Buffer.from(stdin+"\n")]),false);
  if(result.status!=="ok") return result;
  return {status:"ok",ms:result.ms,stdout:result.data.toString("utf8").trim()};
}
