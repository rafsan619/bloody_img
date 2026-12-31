/** Crafted files that try to carry text through, and breakage that the other tests would miss. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { addMeta, readMeta, stripPrivate } from '../../src/files/meta.ts';
import type { Kind } from '../../src/engine/types.ts';
import {
  corpus, exifSegment, inJpeg, inPng, jpeg, latin, pixels, png, pngChunk, profile,
  riff, riffChunk, segment, tiff, webp, webpChunks,
} from './fixtures.ts';

const TEXT = latin('PLANTED GPS 51.5 -0.1 ');
const has = (b: Uint8Array, text: string) => Buffer.from(b).includes(latin(text));
const fresh = { jpeg, png, webp: () => webp() };
const cat = (...parts: Uint8Array[]) => Buffer.concat(parts);
const zeros = (n: number) => Buffer.alloc(n);

/** Neither the kept original nor a re-encoded picture given its metadata may hold the text. */
async function sealed(kind: Kind, dirty: Buffer, label: string) {
  const kept = stripPrivate(dirty, kind);
  assert.ok(!has(kept, 'PLANTED'), `kept original: ${label}`);
  const again = await addMeta(await fresh[kind](), kind, await readMeta(dirty, kind));
  assert.ok(!has(again, 'PLANTED'), `re-encoded: ${label}`);
  return kept;
}

// PNG

const LENGTHS = { sRGB: 1, gAMA: 4, cHRM: 32, cICP: 4, pHYs: 9, sBIT: 3, bKGD: 6, tRNS: 6, mDCV: 24, cLLI: 8, acTL: 8, fcTL: 26 };

test('a padded PNG chunk is dropped', async () => {
  const base = await png();
  for (const [type, length] of Object.entries(LENGTHS)) {
    const kept = await sealed('png', inPng(base, pngChunk(type, cat(zeros(length), TEXT))), type);
    assert.deepEqual(kept, new Uint8Array(base), type);
  }
  await sealed('png', inPng(base, pngChunk('sPLT', cat(TEXT, latin('\0\x08')))), 'sPLT');
  await sealed('png', inPng(base, pngChunk('hIST', TEXT)), 'hIST');
  await sealed('png', inPng(base, pngChunk('fdAT', TEXT)), 'fdAT without acTL');
  await sealed('png', inPng(base, pngChunk('fcTL', TEXT.subarray(0, 22))), 'fcTL without acTL');
  await sealed('png', inPng(base, pngChunk('PLTE', TEXT.subarray(0, 21))), 'palette in a full-colour picture');
});

test('only the first of a repeated PNG chunk is kept', async () => {
  const base = await png();
  const first = pngChunk('gAMA', latin('\0\0\xb1\x8f'));
  const kept = await sealed('png', inPng(base, first, pngChunk('gAMA', latin('PLAN')), pngChunk('gAMA', latin('TED '))), 'gAMA');
  assert.deepEqual(kept, new Uint8Array(inPng(base, first)));
});

test('the PNG profile name is written as icc, or the chunk is dropped', async () => {
  const z = deflateSync(await profile());
  const named = inPng(await png(), pngChunk('iCCP', cat(latin('PLANTED name\0\0'), z)));
  const kept = await sealed('png', named, 'name');
  assert.deepEqual((await sharp(kept).metadata()).icc, await profile());
  await sealed('png', inPng(await png(), pngChunk('iCCP', cat(latin('x\0\0'), TEXT))), 'not compressed data');
  await sealed('png', inPng(await png(), pngChunk('iCCP', TEXT)), 'no name');
});

test('every PNG chunk that changes the look is kept, byte for byte', async () => {
  // Without sharp's own pHYs, so that the one added here is the first.
  const whole = await png();
  const at = whole.indexOf('pHYs') - 4;
  const base = at < 0 ? whole : cat(whole.subarray(0, at), whole.subarray(at + 21));
  for (const [type, data] of Object.entries({
    sRGB: zeros(1), gAMA: latin('\0\0\xb1\x8f'), cHRM: Buffer.alloc(32, 1), cICP: Buffer.from([1, 13, 0, 1]),
    pHYs: Buffer.from([0, 0, 11, 19, 0, 0, 11, 19, 1]), sBIT: Buffer.from([8, 8, 8]), bKGD: zeros(6), tRNS: zeros(6),
    mDCV: zeros(24), cLLI: zeros(8),
  })) {
    const file = inPng(base, pngChunk(type, data));
    assert.deepEqual(stripPrivate(file, 'png'), new Uint8Array(file), type);
  }
  const palette = await sharp(corpus('photo-goose.jpg')).resize(64, 48).png({ palette: true }).toBuffer();
  assert.deepEqual(stripPrivate(palette, 'png'), new Uint8Array(palette));
});

test('an animated PNG keeps acTL, fcTL and fdAT', async () => {
  const base = await png();
  const still = inPng(base, pngChunk('acTL', Buffer.from([0, 0, 0, 2, 0, 0, 0, 0])), pngChunk('fcTL', zeros(26)));
  const file = cat(still.subarray(0, -12), pngChunk('fcTL', zeros(26)), pngChunk('fdAT', Buffer.alloc(40, 2)), still.subarray(-12));
  assert.deepEqual(stripPrivate(file, 'png'), new Uint8Array(file));
  assert.equal((await readMeta(file, 'png')).animated, true);
});

test('tIME goes', async () => {
  const file = inPng(await png(), pngChunk('tIME', Buffer.from([7, 234, 1, 1, 1, 1, 1])));
  assert.ok(!has(stripPrivate(file, 'png'), 'tIME'));
});

// JPEG

test('blocks that only hierarchical or late-sized JPEGs use are dropped', async () => {
  const base = await jpeg();
  for (const marker of [0xdc, 0xde, 0xdf]) {
    await sealed('jpeg', inJpeg(base, segment(marker, TEXT)), marker.toString(16));
    await sealed('jpeg', cat(base.subarray(0, -2), segment(marker, TEXT), base.subarray(-2)), `${marker.toString(16)} after the scan`);
  }
  await sealed('jpeg', inJpeg(base, segment(0xdd, cat(zeros(2), TEXT))), 'long DRI');
  const early = stripPrivate(inJpeg(base, segment(0xdc, latin('PL'))), 'jpeg');
  assert.deepEqual(early, new Uint8Array(base));
  const after = cat(base.subarray(0, -2), segment(0xdc, Buffer.from([0, 48])), base.subarray(-2));
  assert.deepEqual(stripPrivate(after, 'jpeg'), new Uint8Array(after));
});

test('text between progressive scans goes, and the scans stay', async () => {
  const file = await sharp(corpus('photo-goose.jpg')).resize(64, 48).jpeg({ progressive: true }).toBuffer();
  let third = 0;
  for (let i = 0; i < 3; i++) third = file.indexOf(Buffer.from([0xff, 0xda]), third + 2);
  const dirty = cat(file.subarray(0, third), segment(0xfe, TEXT), exifSegment(cat(tiff(6), TEXT)), file.subarray(third));
  assert.deepEqual(stripPrivate(dirty, 'jpeg'), new Uint8Array(file));
});

test('a second picture after a scan with no end marker goes', async () => {
  const base = await jpeg();
  const second = inJpeg(base, segment(0xfe, TEXT));
  const kept = stripPrivate(cat(base.subarray(0, -2), second), 'jpeg');
  assert.deepEqual(kept, new Uint8Array(base.subarray(0, -2)));
});

test('the Adobe block stays, once', async () => {
  const cmyk = stripPrivate(corpus('odd-cmyk.jpg'), 'jpeg');
  assert.ok(has(cmyk, 'Adobe'));
  const adobe = segment(0xee, latin('Adobe\0\x64\0\0\0\0\x01'));
  const base = await jpeg();
  const twice = stripPrivate(inJpeg(base, adobe, segment(0xee, latin('Adobe\0PLANTE'))), 'jpeg');
  assert.deepEqual(twice, new Uint8Array(inJpeg(base, adobe)));
});

test('the orientation block is written after the JFIF header', async () => {
  const jfif = segment(0xe0, latin('JFIF\0\x01\x01\0\0\x01\0\x01\0\0'));
  const base = await jpeg();
  const after = stripPrivate(inJpeg(base, jfif, exifSegment(tiff(6))), 'jpeg');
  assert.deepEqual(after, new Uint8Array(inJpeg(base, jfif, exifSegment(tiff(6)))));
  const added = await addMeta(inJpeg(base, jfif), 'jpeg', { icc: null, orientation: 6 });
  assert.deepEqual(added, new Uint8Array(inJpeg(base, jfif, exifSegment(tiff(6)))));
});

// Colour profiles

const app2 = (n: number, of: number, data: Uint8Array) => segment(0xe2, cat(latin('ICC_PROFILE\0'), Buffer.from([n, of]), data));
const iccp = (data: Uint8Array) => riffChunk('ICCP', data);
const image = async () => webpChunks(await webp()).map((c) => riffChunk(c.type, c.data));
const vp8x = (flags: number) => riffChunk('VP8X', Buffer.from([flags, 0, 0, 0, 63, 0, 0, 47, 0, 0]));

test('a fake colour profile is dropped', async () => {
  const base = await jpeg();
  await sealed('jpeg', inJpeg(base, app2(1, 1, TEXT)), 'one part');
  await sealed('jpeg', inJpeg(base, app2(1, 2, TEXT)), 'a part is missing');
  await sealed('jpeg', inJpeg(base, app2(1, 1, Buffer.alloc(400, 'PLANTED '))), 'long and fake');
  // Right length and an empty tag table, but no "acsp" signature.
  const unsigned = zeros(200);
  unsigned.writeUInt32BE(200, 0);
  unsigned.write('RGB ', 16);
  unsigned.write('PLANTED', 140);
  await sealed('jpeg', inJpeg(base, app2(1, 1, unsigned)), 'no signature');
  await sealed('webp', riff(vp8x(0x20), iccp(TEXT), ...(await image())), 'WebP');
  await sealed('webp', riff(...(await image()), iccp(TEXT)), 'simple WebP');
});

test('a padded colour profile is cut to its own length', async () => {
  const real = await profile();
  const padded = cat(real, TEXT);
  const files: [Kind, Buffer][] = [
    ['jpeg', inJpeg(await jpeg(), app2(1, 1, padded))],
    ['webp', riff(vp8x(0x20), iccp(padded), ...(await image()))],
  ];
  for (const [kind, file] of files) {
    const kept = await sealed(kind, file, kind);
    assert.deepEqual((await sharp(kept).metadata()).icc, real, kind);
    assert.deepEqual(await pixels(kept), await pixels(file), kind);
  }
  const png1 = inPng(await png(), pngChunk('iCCP', cat(latin('icc\0\0'), deflateSync(padded, { level: 0 }))));
  assert.deepEqual(Buffer.from((await readMeta(png1, 'png')).icc!), real);
});

test('one colour profile is kept: the one before the first scan, or the first WebP chunk', async () => {
  const real = await profile();
  const base = await jpeg();
  const late = cat(inJpeg(base, app2(1, 1, real)).subarray(0, -2), app2(7, 9, TEXT), base.subarray(-2));
  assert.deepEqual((await sharp(await sealed('jpeg', late, 'late part')).metadata()).icc, real);
  const two = riff(vp8x(0x20), iccp(real), iccp(cat(real, TEXT)), ...(await image()));
  assert.equal(webpChunks(await sealed('webp', two, 'two chunks')).filter((c) => c.type === 'ICCP').length, 1);
});

// WebP

test('a still WebP keeps one picture and nothing beside it', async () => {
  const parts = await image();
  const frame = riffChunk('ANMF', cat(zeros(16), riffChunk('VP8 ', TEXT)));
  for (const [label, extra] of Object.entries({
    'second VP8': riffChunk('VP8 ', TEXT),
    'second VP8L': riffChunk('VP8L', TEXT),
    'frame': frame,
    'alpha after the picture': riffChunk('ALPH', TEXT),
    'animation settings': riffChunk('ANIM', TEXT.subarray(0, 6)),
  })) {
    const file = riff(vp8x(0), ...parts, extra);
    const kept = await sealed('webp', file, label);
    assert.deepEqual(kept, new Uint8Array(riff(vp8x(0), ...parts)), label);
  }
  const lossless = webpChunks(await webp({ lossless: true })).map((c) => riffChunk(c.type, c.data));
  await sealed('webp', riff(vp8x(0), riffChunk('ALPH', TEXT), ...lossless), 'alpha before VP8L');
});

test('an animated WebP keeps its frames, and one picture in each', () => {
  const file = corpus('odd-animated.webp');
  assert.deepEqual(stripPrivate(file, 'webp'), new Uint8Array(file));
  const chunks = webpChunks(file).map((c) =>
    riffChunk(c.type, c.type === 'ANMF' ? cat(c.data, riffChunk('VP8 ', TEXT)) : c.data));
  const kept = stripPrivate(riff(...chunks, riffChunk('VP8 ', TEXT)), 'webp');
  assert.deepEqual(kept, new Uint8Array(file));
});

test('a see-through WebP keeps its alpha chunk', async () => {
  const file = await sharp({ create: { width: 33, height: 21, channels: 4, background: { r: 9, g: 8, b: 7, alpha: 0.5 } } })
    .webp().toBuffer();
  assert.ok(has(file, 'ALPH'));
  assert.deepEqual(stripPrivate(file, 'webp'), new Uint8Array(file));
});

test('the WebP header no longer promises EXIF or XMP', async () => {
  const file = riff(vp8x(0x0c), ...(await image()), riffChunk('EXIF', tiff(1)), riffChunk('XMP ', TEXT));
  assert.equal(webpChunks(stripPrivate(file, 'webp'))[0]!.data[0], 0);
});

// EXIF

test('only the first EXIF block counts, even with no orientation in it', async () => {
  const none = tiff(6, false, 0x0100);
  const [j, p, w] = [await jpeg(), await png(), await image()];
  for (const [first, second, expected] of [[none, tiff(6), 1], [tiff(1), tiff(6), 1], [tiff(6), tiff(3, true), 6]] as const) {
    const files: [Kind, Buffer][] = [
      ['jpeg', inJpeg(j, exifSegment(first), exifSegment(second))],
      ['png', inPng(p, pngChunk('eXIf', first), pngChunk('eXIf', second))],
      ['webp', riff(vp8x(8), ...w, riffChunk('EXIF', first), riffChunk('EXIF', second))],
    ];
    for (const [kind, file] of files) {
      assert.equal((await readMeta(file, kind)).orientation, expected, kind);
      assert.equal((await sharp(stripPrivate(file, kind)).metadata()).orientation ?? 1, expected, kind);
    }
  }
});

test('an orientation listed more than once uses the first value', async () => {
  const base = await jpeg();
  const two = tiff(6);
  two.writeUInt32BE(2, 14);
  two.writeUInt16BE(3, 20);
  const three = cat(tiff(1), Buffer.from([0, 8, 0, 3, 0, 3]));
  three.writeUInt32BE(3, 14);
  three.writeUInt32BE(26, 18);
  assert.equal((await readMeta(inJpeg(base, exifSegment(two)), 'jpeg')).orientation, 6);
  assert.equal((await readMeta(inJpeg(base, exifSegment(three)), 'jpeg')).orientation, 8);
  const outside = tiff(6);
  outside.writeUInt32BE(3, 14);
  assert.equal((await readMeta(inJpeg(base, exifSegment(outside)), 'jpeg')).orientation, 1);
});

// Memory

test('40 MB of tiny blocks is stripped and read in a small heap, in seconds', { timeout: 120_000 }, () => {
  for (const shape of ['jpeg-comments', 'jpeg-alternating', 'jpeg-profile-parts', 'png-chunks', 'webp-chunks', 'webp-frames']) {
    const out = execFileSync(process.execPath, ['--max-old-space-size=300', 'test/files/tiny-blocks.ts', shape], { encoding: 'utf8' });
    const { ms, peakMB } = JSON.parse(out) as { ms: number; peakMB: number };
    // Each takes 2 to 5 seconds alone. The limit leaves room for other tests running beside it.
    assert.ok(ms < 30_000, `${shape} took ${ms} ms`);
    assert.ok(peakMB < 700, `${shape} used ${peakMB} MB`);
  }
});

test('tables and frame headers that no scan will read are dropped', async () => {
  const base = await jpeg();
  for (const marker of [0xc0, 0xc4, 0xcc, 0xda, 0xdb, 0xdd]) {
    // After the only scan, a decoder that has the picture reads no further.
    const file = cat(base.subarray(0, -2), segment(marker, marker === 0xdd ? latin('PL') : TEXT), base.subarray(-2));
    if (marker === 0xda) continue; // A scan's bytes are picture data.
    assert.deepEqual(stripPrivate(file, 'jpeg'), new Uint8Array(base), marker.toString(16));
  }
  const progressive = await sharp(corpus('photo-goose.jpg')).resize(64, 48).jpeg({ progressive: true }).toBuffer();
  const second = progressive.indexOf(Buffer.from([0xff, 0xda]), progressive.indexOf(Buffer.from([0xff, 0xda])) + 2);
  const dirty = cat(progressive.subarray(0, second), segment(0xc0, TEXT), progressive.subarray(second));
  assert.deepEqual(stripPrivate(dirty, 'jpeg'), new Uint8Array(progressive));
});

test('a profile written twice is kept once', async () => {
  const real = await profile();
  const base = await jpeg();
  const half = real.length >> 1;
  const whole = app2(1, 1, real);
  const first = app2(1, 2, real.subarray(0, half));
  const second = app2(2, 2, real.subarray(half));
  for (const [label, parts] of Object.entries({
    'one part twice': [whole, whole],
    'two parts, both twice': [first, second, first, second],
    'many copies': Array<Buffer>(600).fill(whole),
  })) {
    const file = inJpeg(base, ...parts);
    assert.deepEqual(Buffer.from((await readMeta(file, 'jpeg')).icc!), real, label);
    assert.deepEqual(stripPrivate(file, 'jpeg'), new Uint8Array(inJpeg(base, whole)), label);
  }
});

test('two different parts with one number break the set', async () => {
  const real = await profile();
  const base = await jpeg();
  const other = Buffer.from(real);
  other[other.length - 1]! ^= 1;
  for (const parts of [[app2(1, 1, real), app2(1, 1, other)], [app2(1, 1, real), app2(1, 1, cat(real, TEXT))], [app2(1, 1, real), app2(1, 2, real)]]) {
    const file = inJpeg(base, ...parts);
    assert.equal((await readMeta(file, 'jpeg')).icc, null);
    assert.deepEqual(stripPrivate(file, 'jpeg'), new Uint8Array(base));
  }
});
