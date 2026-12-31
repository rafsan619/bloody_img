// Gate 1: is Blood good enough for this? Prints one row per condition and
// writes docs/results/gate1.md. Usage: node scripts/gate1.mjs [module.wasm]
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, release } from 'node:os';
import { brotliCompressSync, crc32, gzipSync } from 'node:zlib';
import * as fc from 'fast-check';
import jpegJs from 'jpeg-js';
import { PNG } from 'pngjs';
import sharp from 'sharp';
import { ssim } from 'ssim.js'; // always with downsample: false, or it forgives visible damage
import { Codec, CodecError } from '../src/core/codec.ts';

const dir = 'test/corpus/';
const SEED = 20270101, MUTANTS = 10_000, PARTS = 4;
const MAX_COLOUR_GAP = 5; // average difference per channel; losing all colour gives far more
const [part, wasm = 'build/release.wasm', arg] = process.argv[2]?.startsWith('--') ? process.argv.slice(2) : ['--all', ...process.argv.slice(2)];
const module = await WebAssembly.compile(readFileSync(wasm));
const files = readdirSync(dir).filter((f) => /\.(jpg|png|webp)$/.test(f)).sort();
const load = (f) => new Uint8Array(readFileSync(dir + f));
// Compare stored pixels. Otherwise sharp converts the original's colours by its
// profile, which Blood leaves alone, and the two can't be compared.
const raw = async (b) => {
  const { data, info } = await sharp(b, { ignoreIcc: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
};

/** The worst channel's average difference. SSIM only sees brightness. */
const colourGap = (a, b) => {
  const sum = [0, 0, 0];
  for (let i = 0; i < a.data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += Math.abs(a.data[i + c] - b.data[i + c]);
  return Math.max(...sum) / (a.data.length / 4);
};

async function quality() {
  const codec = await Codec.create(module);
  const rows = [];
  for (const f of files.filter((f) => f.startsWith('photo-'))) {
    const original = load(f);
    const pic = codec.open(original, 48e6);
    const out = pic.encode('jpeg', 80).bytes;
    pic.free();
    const [a, b] = [await raw(original), await raw(out)];
    // The usual JPEG library with the same settings.
    const usual = await sharp(original, { ignoreIcc: true }).jpeg({ quality: 80, chromaSubsampling: '4:2:0', optimiseCoding: false }).toBuffer();
    const second = jpegJs.decode(out, { maxMemoryUsageInMB: 2048 });
    const valid = b.width === a.width && b.height === a.height && second.width === a.width && second.height === a.height;
    rows.push({ f, before: original.length, after: out.length, valid, ssim: ssim(a, b, { downsample: false }).mssim, gap: colourGap(a, b), usual: usual.length, usualSsim: ssim(a, await raw(usual), { downsample: false }).mssim });
  }
  for (const f of files.filter((f) => f.startsWith('screen-'))) {
    const original = load(f);
    const pic = codec.open(original, 48e6);
    const out = pic.encode('png', 100).bytes;
    pic.free();
    const want = Buffer.from(PNG.sync.read(Buffer.from(original)).data);
    const one = Buffer.from(PNG.sync.read(Buffer.from(out)).data), two = Buffer.from((await raw(out)).data);
    rows.push({ f, before: original.length, after: out.length, valid: want.equals(one) && want.equals(two), exact: true });
  }
  return rows;
}

async function speed() {
  const codec = await Codec.create(module);
  const bytes = load('photo-tokyo.jpg');
  const { width, height } = codec.inspect(bytes);
  const ms = [];
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    const pic = codec.open(bytes, 48e6);
    pic.encode('jpeg', 80);
    pic.free();
    ms.push(performance.now() - t);
  }
  return { megapixels: (width * height) / 1e6, runs: ms.map(Math.round), median: Math.round(ms.sort((a, b) => a - b)[2]) };
}

async function steady() {
  const codec = await Codec.create(module);
  const good = ['odd-cmyk.jpg', 'odd-progressive.jpg', 'odd-16bit.png', 'odd-interlaced.png', 'odd-1x20000.png', 'odd-lossy.webp', 'odd-lossless.webp', 'odd-turned-6.jpg', 'screen-form.png', 'screen-dark.png', 'photo-goose.jpg'].map(load);
  const bad = [...good.slice(1, 5).map((b) => b.subarray(0, b.length >> 1)), new Uint8Array(40)];
  const list = [...good, ...bad]; // 16 pictures in 3 formats: all 48 pairs come before call 50
  let at50 = 0, refused = 0;
  for (let i = 1; i <= 1000; i++) {
    try {
      const pic = codec.open(list[(i - 1) % list.length], 48e6);
      try { pic.encode(['png', 'jpeg', 'webp'][Math.floor((i - 1) / list.length) % 3], 80); } finally { pic.free(); }
    } catch (e) {
      if (!(e instanceof CodecError) || codec.dead) throw e;
      refused++;
    }
    if (i === 50) at50 = codec.memoryBytes;
  }
  return { at50, at1000: codec.memoryBytes, refused };
}

/** Correct PNG checksums, so damage gets past the first check. */
function fixPng(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  for (let at = 8; at + 12 <= b.length;) {
    const len = v.getUint32(at);
    if (at + 12 + len > b.length) break;
    v.setUint32(at + 8 + len, crc32(b.subarray(at + 4, at + 8 + len)));
    at += 12 + len;
  }
}

async function fuzz(index) {
  const bases = files.map((f) => [f, load(f)]).filter(([, b]) => b.length < 150_000);
  // Even over the whole file. fc.double favours tiny values, which would put
  // almost every change on the first byte.
  const spot = fc.integer({ min: 0, max: 2 ** 30 - 1 }).map((n) => n / 2 ** 30);
  const byte = fc.nat(255);
  const plan = fc.record({
    base: fc.nat(bases.length - 1),
    fix: fc.boolean(),
    how: fc.oneof(
      fc.record({ t: fc.constant('flip'), near: fc.boolean(), edits: fc.array(fc.tuple(spot, byte), { minLength: 1, maxLength: 20 }) }),
      fc.record({ t: fc.constant('cut'), at: spot }),
      fc.record({ t: fc.constant('swap'), a: spot, b: spot, n: fc.integer({ min: 1, max: 4096 }) }),
    ),
  });
  const plans = await fc.sample(plan, { seed: SEED, numRuns: MUTANTS * 1.5 });
  let codec = await Codec.create(module);
  const out = { ran: 0, opened: 0, deep: 0, slowest: 0, crashes: [] };
  for (let i = index; i < plans.length && out.ran < MUTANTS / PARTS; i += PARTS) {
    const { base, fix, how } = plans[i];
    const [name, source] = bases[base];
    let b = source.slice();
    if (how.t === 'flip') for (const [p, v] of how.edits) b[Math.floor(p * (how.near ? Math.min(700, b.length) : b.length))] = v;
    if (how.t === 'cut') b = b.slice(0, Math.floor(how.at * b.length));
    if (how.t === 'swap') {
      const n = Math.min(how.n, b.length >> 1), p = Math.floor(how.a * (b.length - n)), q = Math.floor(how.b * (b.length - n));
      const x = b.slice(p, p + n), y = b.slice(q, q + n);
      b.set(y, p);
      b.set(x, q);
    }
    if (fix && b[0] === 0x89) fixPng(b);
    if (Buffer.compare(b, source) === 0) continue; // nothing was damaged
    if (b.length >= 12 && b[0] === source[0] && b[1] === source[1]) out.deep++;
    const t = performance.now();
    try {
      const pic = codec.open(b, 24e6);
      out.opened++;
      try { pic.encode(['png', 'jpeg', 'webp'][i % 3], 80); } finally { pic.free(); }
    } catch (e) {
      if (codec.dead || !(e instanceof CodecError)) {
        mkdirSync('build/crashes', { recursive: true });
        writeFileSync(`build/crashes/${i}-${name}`, b);
        out.crashes.push({ i, name, how: how.t, error: String(e.cause ?? e).slice(0, 160) });
        codec = await Codec.create(module);
      }
    }
    out.slowest = Math.max(out.slowest, performance.now() - t);
    out.ran++;
  }
  return out;
}

if (part !== '--all') {
  const run = { '--quality': quality, '--speed': speed, '--steady': steady, '--fuzz': () => fuzz(Number(arg)) }[part];
  console.log(JSON.stringify(await run()));
} else {
  const child = (...args) => new Promise((done, fail) => {
    const p = spawn(process.execPath, [process.argv[1], args[0], wasm, ...args.slice(1)], { stdio: ['ignore', 'pipe', 'inherit'] });
    let s = '';
    p.stdout.on('data', (d) => (s += d));
    p.on('close', (c) => (c === 0 ? done(JSON.parse(s)) : fail(new Error(`${args[0]} stopped with ${c}`))));
  });
  // The unit tests again, this time on the module that would ship.
  const tests = spawnSync(process.execPath, ['--test', 'test/core/*.test.ts'], { env: { ...process.env, CORE_WASM: wasm }, encoding: 'utf8' });
  const count = (k) => Number(tests.stdout.match(new RegExp(`${k} (\\d+)`))?.[1] ?? 0);
  const s = await child('--speed'); // alone, so nothing slows it down
  const [q, m, ...parts] = await Promise.all([child('--quality'), child('--steady'), ...Array.from({ length: PARTS }, (_, i) => child('--fuzz', String(i)))]);
  const f = { ran: 0, opened: 0, deep: 0, slowest: 0, crashes: [] };
  for (const p of parts) { f.ran += p.ran; f.opened += p.opened; f.deep += p.deep; f.slowest = Math.max(f.slowest, p.slowest); f.crashes.push(...p.crashes); }
  const bytes = readFileSync(wasm), gz = gzipSync(bytes, { level: 9 }).length, br = brotliCompressSync(bytes).length;
  const imports = WebAssembly.Module.imports(module).length;
  const photos = q.filter((r) => 'ssim' in r), screens = q.filter((r) => r.exact), low = Math.min(...photos.map((r) => r.ssim)), gap = Math.max(...photos.map((r) => r.gap));
  const good = (r) => r.valid && r.ssim >= r.usualSsim - 0.0005 && r.after <= r.usual * 1.01;
  const n = (x) => x.toLocaleString('en-US');
  const rows = [
    ['0. Unit tests on this module', 'all pass', `${count('pass')} passed, ${count('fail')} failed`, tests.status === 0 && count('pass') > 0],
    ['1. Asks the browser for nothing', '0 imports', `${imports}`, imports === 0],
    ['2a. JPEG valid in two decoders, and as good as the usual library', 'SSIM within 0.0005, at most 1% bigger', `${photos.filter(good).length} of ${photos.length}, lowest SSIM ${low.toFixed(4)}`, photos.length === 10 && photos.every(good)],
    ['2b. JPEG colour, average difference per channel', `at most ${MAX_COLOUR_GAP} of 255`, `worst ${gap.toFixed(2)}`, gap <= MAX_COLOUR_GAP],
    ['2c. PNG exact in two decoders', '10 of 10', `${screens.filter((r) => r.valid).length} of ${screens.length}`, screens.length === 10 && screens.every((r) => r.valid)],
    [`3. ${s.megapixels.toFixed(1)}-megapixel JPEG, open and save`, 'at most 3,000 ms', `${n(s.median)} ms (median of ${s.runs.join(', ')})`, s.megapixels >= 12 && s.median <= 3000],
    ['4. Module after gzip', 'at most 300,000 bytes', `${n(gz)} bytes`, gz <= 300_000],
    ['5a. Memory after 1,000 calls', 'same as after 50', `${n(m.at50)} then ${n(m.at1000)} bytes`, m.at50 === m.at1000],
    ['5b. Damaged files', `${n(MUTANTS)} with 0 crashes, none over 5 s`, `${n(f.ran)} tried, ${f.crashes.length} crashes, slowest ${n(Math.round(f.slowest))} ms`, f.ran === MUTANTS && f.crashes.length === 0 && f.slowest <= 5000],
  ];
  const ok = rows.every((r) => r[3]);
  const md = `# Gate 1 results

**${ok ? 'PASS' : 'FAIL'}** on ${process.platform === 'win32' ? 'Windows' : process.platform} (${release()}), ${cpus()[0].model.trim()}, Node ${process.version}, ${new Date().toISOString().slice(0, 10)}.

| Condition | Needed | Measured | |
|---|---|---|---|
${rows.map((r) => `| ${r[0]} | ${r[1]} | ${r[2]} | ${r[3] ? 'Pass' : '**Fail**'} |`).join('\n')}

Module: ${n(bytes.length)} bytes raw, ${n(gz)} gzip, ${n(br)} Brotli. Of the damaged files, ${n(f.deep)} kept their first bytes, so a decoder had to read them, and ${n(f.opened)} still opened.

## Each picture

"Usual library" is libjpeg-turbo through sharp at the same settings.

| File | Before | After | Result | Usual library |
|---|---:|---:|---|---|
${q.map((r) => `| ${r.f} | ${n(r.before)} | ${n(r.after)} | ${r.exact ? (r.valid ? 'exact' : 'DIFFERENT') : `SSIM ${r.ssim.toFixed(4)}`} | ${r.exact ? '' : `${n(r.usual)}, SSIM ${r.usualSsim.toFixed(4)}`} |`).join('\n')}
${f.crashes.length ? `\n## Crashes\n\n| Number | Based on | Damage | Error |\n|---|---|---|---|\n${f.crashes.slice(0, 40).map((c) => `| ${c.i} | ${c.name} | ${c.how} | ${c.error.replace(/\|/g, '/')} |`).join('\n')}\n` : ''}`;
  mkdirSync('docs/results', { recursive: true });
  writeFileSync(`docs/results/gate1${process.platform === 'win32' ? '' : '-' + process.platform}.md`, md);
  console.log(md);
  process.exitCode = ok ? 0 : 1;
}
