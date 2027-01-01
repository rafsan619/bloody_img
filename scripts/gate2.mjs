// Gate 2: is it good enough to be worth using? Writes docs/results/gate2.md.
// Usage: node scripts/gate2.mjs [module.wasm]. Takes about a minute.
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { ssim } from 'ssim.js'; // always with downsample: false
import { Codec } from '../src/core/codec.ts';
import { runJob } from '../src/engine/job.ts';

const dir = 'test/corpus/', PARTS = 4;
const child = process.argv[2] === '--part';
const wasm = (child ? process.argv[3] : process.argv[2]) ?? 'build/release.wasm';
const names = (start) => readdirSync(dir).filter((f) => f.startsWith(start)).sort();
const limits = { maxPixels: 48e6, maxBytes: 150e6 };

const raw = async (b) => {
  const { data, info } = await sharp(b, { ignoreIcc: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
};
const onto = (p, grey) => {
  const data = new Uint8ClampedArray(p.data);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    for (let c = 0; c < 3; c++) data[i + c] = data[i + c] * a + grey * (1 - a);
    data[i + 3] = 255;
  }
  return { ...p, data };
};
/** Full-size SSIM. See-through pictures are judged on white and on black, and the worse one counts. */
const likeness = (a, b) => {
  const clear = a.data.some((v, i) => i % 4 === 3 && v !== 255);
  const one = (x, y) => ssim(x, y, { downsample: false }).mssim;
  return clear ? Math.min(one(onto(a, 255), onto(b, 255)), one(onto(a, 0), onto(b, 0))) : one(a, b);
};
/** The smallest setting that looks at least as good as `target`, or the best there is. */
async function match(make, picture, target) {
  let low = 1, high = 100, best = null;
  while (low <= high) {
    const quality = (low + high) >> 1;
    const bytes = await make(quality);
    const score = likeness(picture, await raw(bytes));
    if (score >= target) {
      best = { quality, size: bytes.length, ssim: score };
      high = quality - 1;
    } else low = quality + 1;
  }
  if (best) return best;
  const bytes = await make(100);
  return { quality: 100, size: bytes.length, ssim: likeness(picture, await raw(bytes)), short: true };
}

async function png(codec, f) {
  const original = readFileSync(dir + f);
  const picture = await raw(original);
  const start = performance.now();
  const ours = await runJob(codec, original, { format: 'png', quality: 80, maxEdge: null }, limits, () => {});
  const ms = performance.now() - start;
  const input = () => sharp(original, { ignoreIcc: true });
  const plan = await input().png({ palette: true, quality: 80, effort: 10 }).toBuffer();
  const score = likeness(picture, await raw(ours.bytes));
  const photo = ours.notes.includes('looks-like-photo');
  const fair = photo ? null : await match((quality) => input().png({ palette: true, quality, effort: 10, compressionLevel: 9, dither: 0 }).toBuffer(), picture, score);
  return { f, before: original.length, ours: ours.bytes.length, ssim: score, photo, ms, megapixels: picture.width * picture.height / 1e6, plan: plan.length, planSsim: likeness(picture, await raw(plan)), fair };
}

async function jpeg(codec, f) {
  const original = readFileSync(dir + f);
  const start = performance.now();
  const ours = await runJob(codec, original, { format: 'jpeg', quality: 80, maxEdge: 1280 }, limits, () => {});
  const ms = performance.now() - start;
  // Both start from the same smaller picture, so only the saving differs.
  const pic = codec.open(original, 48e6);
  const scale = 1280 / Math.max(pic.width, pic.height);
  pic.resize(Math.round(pic.width * scale), Math.round(pic.height * scale));
  const small = Buffer.from(pic.encode('png', 100).bytes);
  const mine = pic.encode('jpeg', 80).bytes;
  pic.free();
  const picture = await raw(small);
  const score = likeness(picture, await raw(mine));
  const moz = await match((quality) => sharp(small).jpeg({ quality, mozjpeg: true }).toBuffer(), picture, score);
  return { f, ours: mine.length, whole: ours.bytes.length, ssim: score, moz, ms };
}

if (child) {
  const codec = await Codec.create(await WebAssembly.compile(readFileSync(wasm)));
  const part = Number(process.argv[4]);
  const work = [...names('screen-').map((f) => [png, f]), ...names('unseen-').map((f) => [png, f]), ...names('photo-').map((f) => [jpeg, f])];
  const out = [];
  for (let i = part; i < work.length; i += PARTS) out.push({ kind: work[i][0].name, ...(await work[i][0](codec, work[i][1])) });
  console.log(JSON.stringify(out));
} else {
  const run = (i) => new Promise((done, fail) => {
    const p = spawn(process.execPath, [process.argv[1], '--part', wasm, String(i)], { stdio: ['ignore', 'pipe', 'inherit'] });
    let s = '';
    p.stdout.on('data', (d) => (s += d));
    p.on('close', (c) => (c === 0 ? done(JSON.parse(s)) : fail(new Error(`part ${i} stopped with ${c}`))));
  });
  const all = (await Promise.all(Array.from({ length: PARTS }, (_, i) => run(i)))).flat().sort((a, b) => a.f.localeCompare(b.f));
  const pngs = all.filter((r) => r.kind === 'png'), jpegs = all.filter((r) => r.kind === 'jpeg');
  const ten = pngs.filter((r) => r.f.startsWith('screen-')), unseen = pngs.filter((r) => r.f.startsWith('unseen-'));
  const sum = (rows, get) => rows.reduce((t, r) => t + get(r), 0);
  const n = (x) => Math.round(x).toLocaleString('en-US');
  const pct = (a, b) => `${a <= b ? '' : '+'}${((a / b - 1) * 100).toFixed(1)}%`;
  const fairOf = (rows) => { const r = rows.filter((x) => x.fair); return pct(sum(r, (x) => x.ours), sum(r, (x) => x.fair.size)); };
  const bytes = readFileSync(wasm), gz = gzipSync(bytes, { level: 9 }).length, br = brotliCompressSync(bytes).length;
  const total = [sum(ten, (r) => r.ours), sum(ten, (r) => r.plan)];
  const mean = [sum(ten, (r) => r.ssim) / ten.length, sum(ten, (r) => r.planSsim) / ten.length];
  const rows = [
    ['Ten screenshots, total size', "at most 1.05 times sharp's", `${n(total[0])} against ${n(total[1])} (${pct(...total)})`, ten.length === 10 && total[0] <= total[1] * 1.05],
    ['Ten screenshots, average SSIM', "no lower than sharp's", `${mean[0].toFixed(5)} against ${mean[1].toFixed(5)}`, mean[0] >= mean[1]],
  ];
  const ok = rows.every((r) => r[3]);
  const photos = unseen.filter((r) => r.photo);
  const table = (list) => `| File | Original | Ours | sharp, plan's settings | sharp, fair | Ours against fair |
|---|---:|---:|---:|---:|---:|
${list.map((r) => `| ${r.f} | ${n(r.before)} | ${n(r.ours)}, ${r.ssim.toFixed(4)} | ${n(r.plan)}, ${r.planSsim.toFixed(4)} | ${r.fair ? `${n(r.fair.size)}, ${r.fair.ssim.toFixed(4)}` : ''} | ${r.fair ? pct(r.ours, r.fair.size) : 'kept exact: looks like a photo'} |`).join('\n')}`;
  const md = `# Gate 2 results

**${ok ? 'PASS' : 'FAIL'}** on ${process.platform === 'win32' ? 'Windows' : process.platform}, ${cpus()[0].model.trim()}, Node ${process.version}. Quality 80 throughout. Written by \`npm run gate2\`.

| Condition | Needed | Measured | |
|---|---|---|---|
${rows.map((r) => `| ${r[0]} | ${r[1]} | ${r[2]} | ${r[3] ? 'Pass' : '**Fail**'} |`).join('\n')}

**These conditions flatter us.** They use the plan's settings for sharp: dithering on, and not its strongest packing. The fair comparison below is the one to quote.

## Fair comparison with sharp

sharp with its strongest packing and no dithering, at the lowest quality that looks at least as good as ours (SSIM at full size), or at its best when it can't reach ours.

| Pictures | Ours against sharp |
|---|---:|
| The ten screenshots, which we tuned on | ${fairOf(ten)} |
| ${unseen.filter((r) => r.fair).length} pictures made for an independent review | ${fairOf(unseen)} |
\nThe second set was not used for tuning, though three of its pictures (inbox, shadows, pixel-art) showed faults that were then fixed.\n${photos.length ? `\nLeft out: ${photos.map((r) => `\`${r.f}\``).join(', ')}. Too photo-like for 256 colours, so we keep the exact PNG (${photos.map((r) => n(r.ours)).join(', ')} bytes) and suggest JPEG. sharp makes ${photos.map((r) => n(r.plan)).join(', ')} bytes, with visible loss.\n` : ''}
## Module size

${n(bytes.length)} bytes raw, **${n(gz)} after gzip**, ${n(br)} after Brotli. The matching jSquash and Squoosh modules total 434,460 after gzip and 358,718 after Brotli, and do somewhat more: stronger JPEG and lossy WebP. The final limit, decided after this gate, is 300,000 after gzip.

## Photos: JPEG against MozJPEG

Both save the same picture, 1,280 pixels on its longest side, and MozJPEG's quality is lowered until its SSIM is no lower than ours. In total ours are ${pct(sum(jpegs, (r) => r.ours), sum(jpegs, (r) => r.moz.size))}. SSIM sees only brightness, though: in [three photos checked separately](photo-details.md), MozJPEG kept colour 1.4 to 2.3 dB better at about the same size. So ours are close, not equal.

| File | Ours | MozJPEG | Ours against it |
|---|---:|---:|---:|
${jpegs.map((r) => `| ${r.f} | ${n(r.ours)}, ${r.ssim.toFixed(4)} | ${n(r.moz.size)}, ${r.moz.ssim.toFixed(4)} | ${pct(r.ours, r.moz.size)} |`).join('\n')}

## Speed

PNG: ${n(sum(ten, (r) => r.ms) / sum(ten, (r) => r.megapixels))} ms per megapixel on the ten screenshots, start to finish, with ${PARTS} running at once.

## Every PNG

Bytes, then SSIM.

${table(ten)}

${table(unseen)}
`;
  writeFileSync('docs/results/gate2.md', md);
  console.log(md);
  process.exitCode = ok ? 0 : 1;
}
