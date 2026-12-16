// No node:wasi, preopened directories, host descriptors or environment passed to the guest.
// Each process accepts one length-prefixed Wasm module and one stdin, never an oracle.
import {readFileSync} from "node:fs";

const payload = readFileSync(0);
const offset = 4 + payload.readUInt32LE(0);
const input = payload.subarray(offset);
const output = Buffer.alloc(8192);
let instance, pos = 0, used = 0, written = 0;
const bytes = () => new Uint8Array(instance.exports.memory.buffer);
const view = () => new DataView(instance.exports.memory.buffer);
const exit = Symbol("exit");
const limit = Symbol("output");
const badfd = () => 8;
function noArgs(count,size) {
  view().setUint32(count,0,true);
  view().setUint32(size,0,true);
  return 0;
}
function transfer(read) {
  return (fd,iov,n,result) => {
    if (read ? fd!==0 : fd!==1 && fd!==2) return 8;
    if (n<0 || n>1024) return 28;
    const mem = bytes(), data = view();
    let total = 0;
    for (let i=0;i<n;i++) {
      const ptr = data.getUint32(iov+8*i,true);
      const len = data.getUint32(iov+8*i+4,true);
      if (ptr+len>mem.length) return 21;
      if (read) {
        const count = Math.min(len,input.length-pos);
        mem.set(input.subarray(pos,pos+count),ptr);
        pos += count;
        total += count;
        if (count<len) break;
      } else {
        used += len;
        if (used>output.length) throw limit;
        if (fd===1) {
          output.set(mem.subarray(ptr,ptr+len),written);
          written += len;
        }
        total += len;
      }
    }
    data.setUint32(result,total,true);
    return 0;
  };
}
const wasi = Object.assign(Object.create(null), {
  args_sizes_get:noArgs, environ_sizes_get:noArgs, args_get:()=>0, environ_get:()=>0,
  fd_read:transfer(true), fd_write:transfer(false), fd_close:badfd, fd_seek:badfd,
  fd_prestat_get:badfd, fd_prestat_dir_name:badfd,
  fd_fdstat_get(fd,ptr) {
    if (fd<0 || fd>2) return 8;
    const mem=bytes();
    mem.fill(0,ptr,ptr+24);
    mem[ptr]=2;
    return 0;
  },
  proc_exit(status) { if (status===0) throw exit; throw Error("nonzero exit"); }
});
try {
  const module = new WebAssembly.Module(payload.subarray(4,offset));
  if (WebAssembly.Module.imports(module).some(i=>i.module!=="wasi_snapshot_preview1" ||
      i.kind!=="function" || !Object.hasOwn(wasi,i.name))) {
    process.exitCode=3;
  } else {
    instance=new WebAssembly.Instance(module,{wasi_snapshot_preview1:wasi});
    instance.exports._start();
  }
} catch (err) {
  if (err!==exit) process.exitCode=err===limit ? 4 : 5;
}
if (!process.exitCode) process.stdout.write(output.subarray(0,written));
