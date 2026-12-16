// Clang and LLD run in WebAssembly against a packaged in-memory sysroot.
import {createToolchain, CLANG_DRIVER_DEFAULT_ARGS, compilerDiagnostics} from "@live-codes/clang-wasm/toolchain";
import {readFileSync} from "node:fs";

const source = readFileSync(0,"utf8");
const tool = await createToolchain();
const {result, raw, error} = await tool.captureCompilerOutput(() =>
  tool.runtime.compileArtifact(source, {
    language:"CPP", fileName:"main.cpp",
    compileArgs:[...CLANG_DRIVER_DEFAULT_ARGS,"-std=gnu++17","-O2","-ferror-limit","4"]
  }));
if (error) {
  process.stderr.write(compilerDiagnostics(raw).join("\n").slice(0,1200) || "Clang compilation failed");
  process.exitCode = 2;
} else {
  process.stdout.write(Buffer.from(result.bytes));
}
tool.dispose();
