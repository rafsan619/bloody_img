// Builds the Blood module to build/core.wasm, and the one only the tests use to
// build/try.wasm. With --release, also shrinks the first with wasm-opt to
// build/release.wasm, which is the one to measure and ship.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';

const llvm = 'C:\\Program Files\\LLVM\\bin\\';
const env = { ...process.env };
if (process.platform === 'win32') {
  if (!env.BLOOD_CC && existsSync(llvm + 'clang.exe')) env.BLOOD_CC = llvm + 'clang.exe';
  if (!env.BLOOD_WASM_LD && existsSync(llvm + 'wasm-ld.exe')) env.BLOOD_WASM_LD = llvm + 'wasm-ld.exe';
}
const out = 'build/core.wasm';
mkdirSync('build', { recursive: true });

/** Builds one package and gives its exit code. */
const build = (name, file) => new Promise((resolve) => {
  const args = ['build', name, '--emit', 'cdylib', '--target', 'wasm32-unknown-unknown', '--opt', 'z', '-o', file];
  const run = spawn('blood', args, { stdio: 'inherit', env });
  run.on('error', (error) => {
    console.error(`Couldn't start blood: ${error.message}. See docs/setup-windows.md.`);
    resolve(1);
  });
  run.on('close', (code) => {
    if (code === 0) console.log(`${file}: ${statSync(file).size} bytes`);
    resolve(code ?? 1);
  });
});
const codes = await Promise.all([build('bloodpix', out), build('palette_try', 'build/try.wasm')]);
const failed = codes.find((code) => code !== 0);
if (failed !== undefined) process.exit(failed);

if (process.argv.includes('--release')) {
  const small = 'build/release.wasm';
  const features = ['simd', 'bulk-memory', 'nontrapping-float-to-int', 'sign-ext', 'mutable-globals', 'multivalue', 'reference-types'];
  const opt = spawnSync(process.execPath, ['node_modules/binaryen/bin/wasm-opt', '-Oz', ...features.map((f) => `--enable-${f}`), out, '-o', small], { stdio: 'inherit' });
  if (opt.status !== 0) process.exit(opt.status ?? 1);
  console.log(`${small}: ${statSync(small).size} bytes`);
}
