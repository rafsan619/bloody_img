import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import jpegJs from 'jpeg-js';
import sharp from 'sharp';
import { CodecError } from '../../src/core/codec.ts';
import { alphaPicture, newCodec, rawPng, toPng } from './helpers.ts';

const W = 64, H = 48;
const code = (c: string) => (e: unknown) => e instanceof CodecError && e.code === c;

/** Colour under a fully see-through pixel can't be seen, so it may change. */
function sameVisible(a: Uint8Array, b: Uint8Array) {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i += 4) {
    assert.equal(a[i + 3], b[i + 3], `alpha at pixel ${i / 4}`);
    if (a[i + 3]) assert.deepEqual([...a.subarray(i, i + 3)], [...b.subarray(i, i + 3)], `colour at pixel ${i / 4}`);
  }
}

test('inspect reads size, kind and transparency', async () => {
  const c = await newCodec();
  assert.deepEqual(c.inspect(toPng(W, H, alphaPicture(W, H))), { width: W, height: H, kind: 'png', hasAlpha: true });
  const jpg = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#844' } }).jpeg().toBuffer();
  assert.deepEqual(c.inspect(jpg), { width: 30, height: 20, kind: 'jpeg', hasAlpha: false });
});

test('png round trip is exact', async () => {
  const px = alphaPicture(W, H);
  const pic = (await newCodec()).open(toPng(W, H, px), 1e6);
  const { bytes, info } = pic.encode('png', 100);
  const back = PNG.sync.read(Buffer.from(bytes));
  assert.deepEqual([back.width, back.height, info.method], [W, H, 'lossless']);
  sameVisible(px, back.data);
});

test('webp round trip is exact', async () => {
  const px = alphaPicture(W, H);
  const { bytes } = (await newCodec()).open(toPng(W, H, px), 1e6).encode('webp', 100);
  const back = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([back.info.width, back.info.height], [W, H]);
  sameVisible(px, back.data);
});

for (const quality of [80, 95]) {
  test(`jpeg at quality ${quality} is valid in two decoders`, async () => {
    const { bytes, info } = (await newCodec()).open(toPng(W, H, alphaPicture(W, H)), 1e6).encode('jpeg', quality);
    const a = jpegJs.decode(bytes);
    const b = await sharp(bytes).metadata();
    assert.deepEqual([a.width, a.height, b.width, b.height, info.method], [W, H, W, H, 'jpeg']);
    assert.equal(b.chromaSubsampling, quality < 90 ? '4:2:0' : '4:4:4');
  });
}

test('transparent becomes white in jpeg', async () => {
  const { bytes } = (await newCodec()).open(toPng(16, 16, new Uint8Array(16 * 16 * 4)), 1e6).encode('jpeg', 80);
  const px = await sharp(bytes).raw().toBuffer();
  assert.ok(px.every((v) => v >= 254));
});

test('resize and turn change the size', async () => {
  const pic = (await newCodec()).open(toPng(W, H, alphaPicture(W, H)), 1e6);
  pic.resize(32, 24);
  assert.deepEqual([pic.width, pic.height], [32, 24]);
  pic.turn(6);
  assert.deepEqual([pic.width, pic.height], [24, 32]);
  assert.throws(() => pic.turn(9), code('unsupported'));
  assert.throws(() => pic.resize(0, 5), code('unsupported'));
});

test('too big is refused before opening, but its size is known', async () => {
  const c = await newCodec();
  const huge = rawPng(30_000, 30_000, null);
  assert.throws(() => c.open(huge, 48_000_000), code('too-big'));
  const { width, height } = c.inspect(huge);
  assert.deepEqual([width, height], [30_000, 30_000]);
  assert.equal(c.dead, false);
});

test('many small chunks still open', async () => {
  const px = alphaPicture(W, H);
  const pic = (await newCodec()).open(rawPng(W, H, px, 12_000), 1e6);
  assert.deepEqual([pic.width, pic.height], [W, H]);
});

test('damaged and foreign files give clear errors', async () => {
  const c = await newCodec();
  const png = toPng(W, H, alphaPicture(W, H));
  assert.throws(() => c.open(png.subarray(0, png.length >> 1), 1e6), code('damaged'));
  assert.throws(() => c.open(new Uint8Array(), 1e6), code('unsupported'));
  assert.throws(() => c.open(Buffer.from('hello there, not a picture'), 1e6), code('unsupported'));
  const gif = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } }).gif().toBuffer();
  assert.throws(() => c.open(gif, 1e6), code('unsupported'));
  assert.throws(() => c.inspect(gif), code('unsupported'));
  const jpg = await sharp(png).jpeg().toBuffer();
  try { c.open(jpg.subarray(0, jpg.length >> 1), 1e6).free(); } catch (e) { assert.ok(code('damaged')(e), String(e)); }
  assert.equal(c.dead, false);
});

test('freeing twice is harmless, and a freed picture is refused', async () => {
  const pic = (await newCodec()).open(toPng(4, 4, alphaPicture(4, 4)), 1e6);
  pic.free();
  pic.free();
  assert.throws(() => pic.encode('png', 100), code('internal'));
});

test('memory is flat over 200 rounds', async () => {
  const c = await newCodec();
  const png = toPng(400, 300, alphaPicture(400, 300));
  let at50 = 0;
  for (let i = 1; i <= 200; i++) {
    const pic = c.open(png, 1e6);
    pic.encode((['png', 'jpeg', 'webp'] as const)[i % 3]!, 80);
    pic.free();
    if (i === 50) at50 = c.memoryBytes;
  }
  assert.equal(c.memoryBytes, at50);
});

test('too many open pictures is out of memory, not a crash', async () => {
  const c = await newCodec();
  const tiny = toPng(1, 1, new Uint8Array(4));
  const open: { free(): void }[] = [];
  assert.throws(() => { for (let i = 0; i < 2000; i++) open.push(c.open(tiny, 1e6)); }, code('out-of-memory'));
  assert.equal(c.dead, false);
  for (const p of open) p.free();
  c.open(tiny, 1e6).free();
});

test('running out of memory is named, even though it ends the module', async () => {
  type Raw = { blood_alloc(n: number, a: number): number; blood_free(p: number, n: number): void };
  const real = WebAssembly.instantiate;
  let raw!: Raw;
  WebAssembly.instantiate = (async (m: WebAssembly.Module, i: WebAssembly.Imports) => {
    const made = await real(m, i);
    raw = made.exports as unknown as Raw;
    return made;
  }) as unknown as typeof real;
  const c = await newCodec().finally(() => { WebAssembly.instantiate = real; });
  // Fill the module's memory, then give 16 MB back. The photo needs 48 MB.
  let last = 0;
  for (const n of [512e6, 64e6, 16e6]) for (let p; (p = raw.blood_alloc(n, 16) >>> 0); ) if (n === 16e6) last = p;
  raw.blood_free(last, 16e6);
  const photo = readFileSync('test/corpus/photo-tokyo.jpg');
  assert.throws(() => c.open(photo, 48e6), code('out-of-memory'));
  assert.equal(c.dead, true);
});

test('an enormous picture still says how big it is', async () => {
  const c = await newCodec();
  assert.throws(() => c.inspect(rawPng(65_536, 65_536, null)), (e: unknown) =>
    e instanceof CodecError && e.code === 'too-big' && e.width === 65_536 && e.height === 65_536);
});

test('odd pixel limits are handled', async () => {
  const c = await newCodec();
  const png = toPng(8, 8, alphaPicture(8, 8));
  c.open(png, Infinity).free();
  c.open(png, 2 ** 32).free();
  for (const bad of [NaN, -1, 0]) assert.throws(() => c.open(png, bad), RangeError);
});
