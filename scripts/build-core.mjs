// Builds the Blood module to build/core.wasm. With --release, also shrinks it
// with wasm-opt to build/release.wasm, which is the one to measure and ship.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';

const llvm = 'C:\\Program Files\\LLVM\\bin\\';
const env = { ...process.env };
if (process.platform === 'win32') {
  if (!env.BLOOD_CC && existsSync(llvm + 'clang.exe')) env.BLOOD_CC = llvm + 'clang.exe';
  if (!env.BLOOD_WASM_LD && existsSync(llvm + 'wasm-ld.exe')) env.BLOOD_WASM_LD = llvm + 'wasm-ld.exe';
}
const out = 'build/core.wasm';
mkdirSync('build', { recursive: true });
const args = ['build', 'squeeze', '--emit', 'cdylib', '--target', 'wasm32-unknown-unknown', '--opt', 'z', '-o', out];
const run = spawnSync('blood', args, { stdio: 'inherit', env });
if (run.error) {
  console.error(`Couldn't start blood: ${run.error.message}. See docs/setup-windows.md.`);
  process.exit(1);
}
if (run.status !== 0) process.exit(run.status ?? 1);
console.log(`${out}: ${statSync(out).size} bytes`);

if (process.argv.includes('--release')) {
  const small = 'build/release.wasm';
  const features = ['simd', 'bulk-memory', 'nontrapping-float-to-int', 'sign-ext', 'mutable-globals', 'multivalue', 'reference-types'];
  const opt = spawnSync(process.execPath, ['node_modules/binaryen/bin/wasm-opt', '-Oz', ...features.map((f) => `--enable-${f}`), out, '-o', small], { stdio: 'inherit' });
  if (opt.status !== 0) process.exit(opt.status ?? 1);
  console.log(`${small}: ${statSync(small).size} bytes`);
}
