import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import sharp from 'sharp';
import { ssim } from 'ssim.js';
import { newCodec } from './helpers.ts';

const dir = 'test/corpus/';
const load = (f: string) => readFileSync(dir + f);
// Stored pixels only: no profile conversion, no automatic turning.
const reference = (b: Uint8Array) => sharp(b, { ignoreIcc: true });
const rgba = async (s: ReturnType<typeof sharp>) => s.ensureAlpha().toColourspace('srgb').raw({ depth: 'uchar' }).toBuffer();

/** Average difference in each channel, so lost colour can't hide in brightness. */
function gaps(a: Uint8Array, b: Uint8Array): number[] {
  assert.equal(a.length, b.length);
  const sum = [0, 0, 0, 0];
  for (let i = 0; i < a.length; i++) sum[i % 4]! += Math.abs(a[i]! - b[i]!);
  return sum.map((s) => s / (a.length / 4));
}

async function throughPng(bytes: Uint8Array, change?: (p: { resize(w: number, h: number): void; turn(o: number): void }) => void) {
  const pic = (await newCodec()).open(bytes, 48e6);
  change?.(pic);
  const png = PNG.sync.read(Buffer.from(pic.encode('png', 100).bytes));
  return { data: png.data as Uint8Array, width: png.width, height: png.height };
}

for (const f of readdirSync(dir).filter((f) => f.startsWith('odd-') && f !== 'odd-animated.webp' && f !== 'odd-16bit.png')) {
  test(`${f} opens with the right colours`, async () => {
    const got = gaps((await throughPng(load(f))).data, await rgba(reference(load(f))));
    // CMYK has no single right answer without its profile.
    const allowed = f === 'odd-cmyk.jpg' ? 12 : 0;
    assert.ok(got.every((g) => g <= allowed), `average differences ${got}`);
  });
}

test('16-bit PNG keeps the high byte of each value', async () => {
  const got = gaps((await throughPng(load('odd-16bit.png'))).data, await rgba(reference(load('odd-16bit.png'))));
  assert.ok(got.every((g) => g <= 1), `average differences ${got}`);
});

test('all eight turns match sharp exactly', async () => {
  for (let o = 1; o <= 8; o++) {
    const bytes = load(`odd-turned-${o}.jpg`);
    const got = await throughPng(bytes, (p) => p.turn(o));
    const { data, info } = await reference(bytes).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([got.width, got.height], [info.width, info.height], `orientation ${o}`);
    assert.deepEqual(gaps(got.data, data), [0, 0, 0, 0], `orientation ${o}`);
  }
});

test('shrinking a photo is close to sharp', async () => {
  const bytes = load('photo-goose.jpg');
  const got = await throughPng(bytes, (p) => p.resize(480, 319));
  const want = await rgba(reference(bytes).resize(480, 319, { kernel: 'lanczos3', fit: 'fill', fastShrinkOnLoad: false }));
  // The two use different shortcuts, so compare likeness and overall colour.
  const picture = (d: Uint8Array) => ({ data: new Uint8ClampedArray(d), width: 480, height: 319 });
  const { mssim } = ssim(picture(got.data), picture(want), { downsample: false });
  assert.ok(mssim >= 0.98, `SSIM ${mssim}`);
  for (let c = 0; c < 4; c++) {
    let shift = 0;
    for (let i = c; i < want.length; i += 4) shift += got.data[i]! - want[i]!;
    shift /= want.length / 4;
    assert.ok(Math.abs(shift) <= 0.25, `channel ${c} is off by ${shift}`);
  }
});

test('jpeg keeps colour as well as the usual library', async () => {
  const bytes = load('photo-flowers.jpg');
  const ours = (await newCodec()).open(bytes, 48e6).encode('jpeg', 80).bytes;
  const usual = await reference(bytes).jpeg({ quality: 80, chromaSubsampling: '4:2:0' }).toBuffer();
  assert.deepEqual(gaps(await rgba(reference(ours)), await rgba(reference(usual))), [0, 0, 0, 0]);
});
