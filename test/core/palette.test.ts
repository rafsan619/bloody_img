// Colour reduction on pictures too big for Blood's own test engine, through the
// tuning module (build/try.wasm, from core/examples/palette_try).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import sharp from 'sharp';
import { toPng } from './helpers.ts';

type Exports = {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;
  blood_alloc(size: number, align: number): number;
  blood_free(ptr: number, size: number): void;
  sqt_open(ptr: number, len: number): bigint;
  sqt_palette(pic: bigint, limit: number, dither: number, step: number, info: number, infoLen: number): bigint;
  sqt_out_len(out: bigint): number;
  sqt_out_read(out: bigint, dst: number, dstLen: number): number;
  sqt_free(pic: bigint, out: bigint): void;
};
type Pixels = { width: number; height: number; data: Uint8Array };

/** The largest error allowed at quality 80 and 90. */
const Q80 = 4500, Q90 = 3190;
const DEFAULT_DITHER = 255;

const compiled = readFile('build/try.wasm').then((b) => WebAssembly.compile(b));

/** Reduces a PNG with a fresh copy of the module. `png` is empty when refused. */
async function reduce(png: Uint8Array, limit: number, dither = DEFAULT_DITHER) {
  const x = (await WebAssembly.instantiate(await compiled, {})).exports as unknown as Exports;
  x.__wasm_call_ctors?.();
  const from = x.blood_alloc(png.length, 16) >>> 0;
  new Uint8Array(x.memory.buffer, from, png.length).set(png);
  const pic = x.sqt_open(from, png.length);
  assert.notEqual(pic, 0n);
  const info = x.blood_alloc(12, 16) >>> 0;
  const out = x.sqt_palette(pic, limit, dither, 3, info, 12);
  const v = new DataView(x.memory.buffer, info, 12);
  const [colours, error] = [v.getUint32(0, true), v.getUint32(4, true)];
  const len = x.sqt_out_len(out) >>> 0;
  const to = x.blood_alloc(Math.max(len, 1), 16) >>> 0;
  x.sqt_out_read(out, to, len);
  return { colours, error, png: new Uint8Array(x.memory.buffer, to, len).slice() };
}

async function pixels(png: Uint8Array): Promise<Pixels> {
  const { data, info } = await sharp(png, { ignoreIcc: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data) };
}

test('over 196,608 different colours', async () => {
  const size = 512;
  const px = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) px.set([x >> 1, y >> 1, (x & 1) + (y & 1) * 2, 255], (y * size + x) * 4);
  assert.equal(new Set(new Uint32Array(px.buffer)).size, 262_144);
  const png = toPng(size, size, px);

  const r = await reduce(png, 30_000, 0);
  // Pinned: more of either means colours are being joined too coarsely, or a
  // step of the search went missing.
  assert.deepEqual([r.colours, r.error], [152, 29_773]);

  const after = await pixels(r.png);
  let total = 0;
  for (let i = 0; i < px.length; i += 4) {
    const [dr, dg, db] = [0, 1, 2].map((c) => px[i + c]! - after.data[i + c]!) as [number, number, number];
    total += 2 * (3 * dr * dr + 4 * dg * dg + 2 * db * db);
  }
  const plain = (total * 1000) / (18 * size * size);
  assert.ok(plain <= r.error, `${plain} is over ${r.error}`);
});

test('no size jump when 256 colours just miss the quality', async () => {
  const photoPage = await readFile('test/corpus/screen-photo-page.png');
  const at80 = await reduce(photoPage, Q80);
  const at90 = await reduce(photoPage, Q90);
  assert.equal(at90.colours, 256);
  assert.ok(at90.error > Q90 && at90.error <= 10_310);
  assert.ok(at90.png.length < at80.png.length * 1.1, `${at80.png.length} became ${at90.png.length}`);
});

test('small coloured details survive on a page of text, at any size', async () => {
  const page = await pixels(await readFile('test/corpus/screen-article.png'));
  const red = [229, 57, 53], green = [34, 197, 94];
  for (const scale of [1, 2, 3]) {
    const [w, h] = [page.width * scale, page.height * scale];
    const px = new Uint8Array(w * h * 4);
    const [from, to] = [new Uint32Array(page.data.buffer), new Uint32Array(px.buffer)];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) to[y * w + x] = from[Math.floor(y / scale) * page.width + Math.floor(x / scale)]!;
    // A badge, a vertical line and a horizontal line, in the empty left margin.
    const shapes: [number[], number, number, number, number][] = [[red, 10, 10, 6, 6], [green, 30, 10, 1, 40], [[14, 165, 233], 10, 60, 40, 1]];
    for (const [c, x0, y0, sw, sh] of shapes) for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) px.set(c, ((y0 + y) * w + x0 + x) * 4);

    const after = await pixels((await reduce(toPng(w, h, px), Q80)).png);
    for (const [c, x0, y0, sw, sh] of shapes) {
      const at = ((y0 + (sh >> 1)) * w + x0 + (sw >> 1)) * 4;
      const got = [...after.data.subarray(at, at + 3)];
      assert.ok(c.every((v, k) => Math.abs(v - got[k]!) <= 6), `${sw} by ${sh} at ${scale}x: ${c} became ${got}`);
    }
  }
});

test('a picture made to be slow is not', async () => {
  // 143,000 colours that all land in one part of the colour table, for the two
  // finest levels of detail.
  const mix = (k: number) => {
    let x = Math.imul(k ^ (k >>> 16), 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    return ((x ^ (x >>> 16)) >>> 0) >>> 15;
  };
  const colours: number[] = [];
  for (let k = 0; k < 2 ** 24; k++) if (mix((k | 0xff000000) >>> 0) < 12_000 && mix((k | 0xff000000) & 0xfefefefe) < 12_000) colours.push((k | 0xff000000) >>> 0);
  const w = 1000, h = Math.floor(colours.length / w);
  assert.ok(h > 100);
  const png = toPng(w, h, new Uint8Array(Uint32Array.from(colours.slice(0, w * h)).buffer));
  const start = performance.now();
  await reduce(png, Q80);
  assert.ok(performance.now() - start < 1000);
});
