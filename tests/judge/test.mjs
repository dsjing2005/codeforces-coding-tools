import assert from "node:assert/strict";
import {compile,run} from "./runner.mjs";
import {verifyReferences} from "./cases.mjs";
verifyReferences();
console.log("PASS reference enumeration and large integer checks");
const probe=compile(`#include <cstdio>
#include <cstdlib>
int main() {
  int n; if(scanf("%d",&n)!=1) return 1;
  if(n==0) printf("ready");
  if(n==1) for(volatile unsigned i=0;;++i) {}
  if(n==2) for(int i=0;i<100000;i++) putchar('a');
  if(n==3) printf("%d",__builtin_wasm_memory_grow(0,4096)==(size_t)-1);
  if(n==4) return 2;
}`);
assert.equal(probe.status,"ok",probe.message);
assert.equal(run(probe.data,"0").stdout,"ready");
assert.equal(run(probe.data,"1").status,"timeout");
assert.equal(run(probe.data,"2").status,"output-limit");
assert.equal(run(probe.data,"3").stdout,"1");
assert.equal(run(probe.data,"4").status,"runtime-error");
console.log("PASS process timeout, output cap, memory growth rejection and abnormal exit");
const file=compile('#include <cstdio>\nint main(){return fopen("file","r")!=nullptr;}');
assert.equal(file.status,"ok",file.message);
assert.equal(run(file.data,"").status,"unsupported-import");
assert.equal(compile("int main( {").status,"compile-error");
console.log("PASS file import denied and invalid C++ rejected");
