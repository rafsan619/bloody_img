import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { addMeta, DamagedError, readMeta, readSize, stripPrivate } from '../../src/files/meta.ts';
import { sniff } from '../../src/files/sniff.ts';
import type { Kind } from '../../src/engine/types.ts';
import {
  badCrc, corpus, exifSegment, inJpeg, inPng, jpeg, latin, pixels, png, pngChunk, profile,
  riff, riffChunk, segment, tiff, webp, webpChunks,
} from './fixtures.ts';

const pictures = readdirSync('test/corpus').filter((f) => /\.(jpg|png|webp)$/.test(f));
const kindOf = (b: Uint8Array) => sniff(b.subarray(0, 32)) as Kind;
const has = (b: Uint8Array, text: string) => Buffer.from(b).includes(latin(text));
const clean = (b: Uint8Array) => assert.ok(!has(b, 'PLANTED'), 'planted text survived');

const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" dc:creator="PLANTED-XMP"/></rdf:RDF></x:xmpmeta>';

/** EXIF holding an artist and a GPS position, as sharp writes it. */
async function gpsTiff(orientation = 1): Promise<Buffer> {
  const file = await sharp(await jpeg())
    .withExif({ IFD0: { Artist: 'PLANTED-ARTIST' }, IFD3: { GPSMapDatum: 'PLANTED-GPS', GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' } })
    .withMetadata({ orientation })
    .jpeg().toBuffer();
  const exif = (await sharp(file).metadata()).exif!;
  assert.ok(has(exif, 'PLANTED-GPS') && has(exif, 'PLANTED-ARTIST'));
  return exif.subarray(6);
}

async function dirtyJpeg(orientation = 1) {
  return inJpeg(await jpeg(),
    exifSegment(await gpsTiff(orientation)),
    segment(0xe1, latin('http://ns.adobe.com/xap/1.0/\0' + xmp)),
    segment(0xed, latin('Photoshop 3.0\x008BIM\x04\x04\0\0\0\0\0\x10\x1c\x02\x50\0\x0bPLANTED-IPTC')),
    segment(0xfe, latin('PLANTED-COMMENT')),
    segment(0xe0, latin('JFXX\0\x10PLANTED-THUMBNAIL')),
    segment(0xe2, latin('MPF\0PLANTED-MPF')),
    segment(0xeb, latin('PLANTED-APP11')),
    segment(0xee, latin('PLANTED-NOT-ADOBE')),
    segment(0xef, latin('PLANTED-APP15')));
}

async function dirtyPng(orientation = 1) {
  return inPng(await png(),
    pngChunk('tEXt', latin('Comment\0PLANTED-COMMENT')),
    pngChunk('zTXt', Buffer.concat([latin('Author\0\0'), deflateSync('PLANTED-ZTXT')])),
    pngChunk('iTXt', latin('XML:com.adobe.xmp\0\0\0\0\0' + xmp)),
    pngChunk('eXIf', await gpsTiff(orientation)),
    pngChunk('tIME', Buffer.from([7, 234, 1, 1, 1, 1, 1])),
    pngChunk('caBX', latin('PLANTED-CONTENT-CREDENTIALS')),
    pngChunk('prVt', latin('PLANTED-PRIVATE-CHUNK')));
}

async function dirtyWebp(orientation = 1) {
  const image = webpChunks(await webp()).filter((c) => c.type === 'VP8 ');
  const vp8x = Buffer.from([0x0c, 0, 0, 0, 63, 0, 0, 47, 0, 0]);
  return riff(riffChunk('VP8X', vp8x), ...image.map((c) => riffChunk(c.type, c.data)),
    riffChunk('EXIF', await gpsTiff(orientation)),
    riffChunk('XMP ', latin(xmp)),
    riffChunk('JUNK', latin('PLANTED-UNKNOWN')));
}

const dirty = { jpeg: dirtyJpeg, png: dirtyPng, webp: dirtyWebp };
const kinds = ['jpeg', 'png', 'webp'] as const;

async function assertNothingPrivate(b: Uint8Array) {
  clean(b);
  const m = await sharp(b).metadata();
  assert.equal(m.xmp, undefined);
  assert.equal(m.iptc, undefined);
  assert.equal(m.comments, undefined);
  assert.equal(m.exif, undefined);
}

for (const kind of kinds) {
  test(`private details go from ${kind}`, async () => {
    const before = await dirty[kind]();
    const m = await sharp(before).metadata();
    assert.ok(m.exif && m.xmp, 'the test file must really hold EXIF and XMP');
    const after = stripPrivate(before, kind);
    await assertNothingPrivate(after);
    assert.deepEqual(await pixels(after), await pixels(before));
  });

  test(`orientation survives stripping from ${kind}, alone`, async () => {
    const after = stripPrivate(await dirty[kind](6), kind);
    clean(after);
    const m = await sharp(after).metadata();
    assert.equal(m.orientation, 6);
    // 6 bytes of "Exif\0\0" at most, then a TIFF block with one entry.
    assert.deepEqual(m.exif!.subarray(m.exif!.length - 26), tiff(6));
    assert.ok(m.exif!.length <= 32);
    assert.equal((await readMeta(after, kind)).orientation, 6);
  });
}

test('the made-up GPS and artist in odd-gps.jpg are gone', async () => {
  const before = corpus('odd-gps.jpg');
  assert.ok(has(before, 'Test Person') && has(before, 'Secret'));
  const after = stripPrivate(before, 'jpeg');
  assert.ok(!has(after, 'Test Person') && !has(after, 'Secret') && !has(after, 'Exif'));
  assert.equal((await sharp(after).metadata()).exif, undefined);
  assert.deepEqual(await pixels(after), await pixels(before));
});

for (const f of pictures) {
  test(`kept original of ${f}: same pixels, nothing private`, async () => {
    const before = corpus(f);
    const kind = kindOf(before);
    const after = stripPrivate(before, kind);
    assert.deepEqual(await pixels(after), await pixels(before));
    const m = await sharp(after).metadata();
    assert.equal(m.xmp, undefined);
    assert.equal(m.iptc, undefined);
    if (m.exif) assert.ok(m.exif.length <= 32);
    assert.deepEqual(m.icc, (await sharp(before).metadata()).icc);
  });
}

test('a thumbnail inside the JFIF header is dropped', async () => {
  const jfif = segment(0xe0, Buffer.concat([latin('JFIF\0\x01\x01\0\0\x01\0\x01\x04\x01'), latin('PLANTED-PIXL')]));
  const file = inJpeg(await jpeg(), jfif);
  const after = stripPrivate(file, 'jpeg');
  clean(after);
  assert.deepEqual(await pixels(after), await pixels(file));
});

test('stray bytes between JPEG segments are dropped', async () => {
  const file = inJpeg(await jpeg(), segment(0xfe, latin('x')), latin('PLANTED-GARBAGE\xff\0PLANTED-MORE'));
  clean(stripPrivate(file, 'jpeg'));
  // Reserved markers, which not every decoder accepts.
  clean(stripPrivate(inJpeg(await jpeg(), segment(0xf0, latin('PLANTED-RESERVED'))), 'jpeg'));
});

test('the caller\'s bytes are never changed or shared', async () => {
  const header = Buffer.from([0x0c, 0, 0, 0, 63, 0, 0, 47, 0, 0]);
  const file = riff(riffChunk('VP8X', header), ...webpChunks(await webp()).map((c) => riffChunk(c.type, c.data)));
  const copy = Buffer.from(file);
  await addMeta(file, 'webp', { icc: await profile() });
  stripPrivate(file, 'webp');
  assert.deepEqual(file, copy);
  const same = await addMeta(file, 'webp', { icc: null });
  same[0] = 0;
  assert.deepEqual(file, copy);
});

test('private chunks inside animation frames go too', async () => {
  const before = corpus('odd-animated.webp');
  let first = true;
  const chunks = webpChunks(before).map((c) => {
    if (c.type !== 'ANMF' || !first) return riffChunk(c.type, c.data);
    first = false;
    return riffChunk('ANMF', Buffer.concat([c.data, riffChunk('XMP ', latin('PLANTED-FRAME'))]));
  });
  assert.ok(!first);
  const after = stripPrivate(riff(...chunks), 'webp');
  clean(after);
  assert.deepEqual(await sharp(after, { animated: true }).raw().toBuffer(), await sharp(before, { animated: true }).raw().toBuffer());
});

test('progressive scans and restart markers are kept whole', async () => {
  const big = sharp(corpus('photo-goose.jpg')).resize(300, 200);
  for (const file of [
    await big.clone().jpeg({ progressive: true }).toBuffer(),
    await big.clone().jpeg({ mozjpeg: true }).toBuffer(),
  ]) {
    assert.deepEqual(stripPrivate(file, 'jpeg'), new Uint8Array(file));
  }
  // Restart markers and stuffed bytes inside a scan are data, not the end.
  const scan = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 2, 1, 0xff, 0x00, 2, 0xff, 0xd0, 3, 0xff, 0xd7, 4, 0xff, 0xd9]);
  assert.deepEqual(stripPrivate(Buffer.concat([scan, latin('PLANTED')]), 'jpeg'), new Uint8Array(scan));
});

test('nothing hides after the end', async () => {
  const second = await dirtyJpeg();
  const cases: [Kind, Buffer][] = [['jpeg', await jpeg()], ['png', await png()], ['webp', await webp()]];
  for (const [kind, file] of cases) {
    const after = stripPrivate(Buffer.concat([file, second, latin('PLANTED-TAIL')]), kind);
    clean(after);
    assert.deepEqual(after, new Uint8Array(file));
  }
});

test('nothing to strip: a clean file comes back byte for byte', async () => {
  const withProfile = await addMeta(await webp(), 'webp', { icc: await profile(200_000) });
  for (const file of [await jpeg(), await png(), await webp(), await webp({ lossless: true }), Buffer.from(withProfile)]) {
    assert.deepEqual(stripPrivate(file, kindOf(file)), new Uint8Array(file));
  }
});

test('the wrong kind is refused', async () => {
  for (const kind of kinds) assert.throws(() => stripPrivate(latin('not a picture at all'), kind), DamagedError);
});

test('orientation is read in both byte orders', async () => {
  for (let o = 1; o <= 8; o++) {
    for (const little of [false, true]) {
      const t = tiff(o, little);
      const files: [Kind, Buffer][] = [
        ['jpeg', inJpeg(await jpeg(), exifSegment(t))],
        ['png', inPng(await png(), pngChunk('eXIf', t))],
        ['webp', riff(riffChunk('EXIF', t))],
        ['webp', riff(riffChunk('EXIF', Buffer.concat([latin('Exif\0\0'), t])))],
      ];
      for (const [kind, file] of files) assert.equal((await readMeta(file, kind)).orientation, o, `${kind} ${o} ${little}`);
    }
  }
});

test('the turned test pictures report their orientation', async () => {
  for (let o = 1; o <= 8; o++) assert.equal((await readMeta(corpus(`odd-turned-${o}.jpg`), 'jpeg')).orientation, o);
});

test('missing, broken or out-of-range orientation is 1', async () => {
  const base = await jpeg();
  const farIfd = tiff(6);
  farIfd.writeUInt32BE(0xfffffff0, 4);
  const manyEntries = tiff(6);
  manyEntries.writeUInt16BE(0xffff, 8);
  manyEntries.writeUInt16BE(0x0100, 10);
  const wrongType = tiff(6);
  wrongType.writeUInt16BE(2, 12);
  const bad = [tiff(0), tiff(9), tiff(6, false, 0x0100), farIfd, manyEntries, wrongType, tiff(6).subarray(0, 15), latin('XX'), Buffer.alloc(0)];
  assert.equal((await readMeta(base, 'jpeg')).orientation, 1);
  for (const t of bad) assert.equal((await readMeta(inJpeg(base, exifSegment(t)), 'jpeg')).orientation, 1);
});

test('profile round trip: 200,000 bytes into JPEG, PNG and WebP', async () => {
  const icc = await profile(200_000);
  const files = [await jpeg(), await png(), await webp(), await webp({ lossless: true })];
  for (const file of files) {
    const kind = kindOf(file);
    const out = await addMeta(file, kind, { icc });
    assert.deepEqual((await sharp(out).metadata()).icc, icc, kind);
    assert.deepEqual(Buffer.from((await readMeta(out, kind)).icc!), icc, kind);
    assert.deepEqual(await pixels(out), await pixels(file), kind);
    // Adding again replaces, never doubles.
    assert.deepEqual(await addMeta(out, kind, { icc }), out);
    if (kind === 'jpeg') assert.equal(Buffer.from(out).toString('latin1').split('ICC_PROFILE\0').length - 1, 4);
  }
});

test('a profile split over several parts is joined in any order', async () => {
  const icc = await profile(150_000);
  const part = (n: number) => segment(0xe2, Buffer.concat([latin('ICC_PROFILE\0'), Buffer.from([n, 3]), icc.subarray((n - 1) * 60_000, n * 60_000)]));
  const base = await jpeg();
  assert.deepEqual(Buffer.from((await readMeta(inJpeg(base, part(3), part(1), part(2)), 'jpeg')).icc!), icc);
  assert.equal((await readMeta(inJpeg(base, part(3), part(1)), 'jpeg')).icc, null);
  assert.equal((await readMeta(inJpeg(base, part(1), part(1), part(2)), 'jpeg')).icc, null);
});

test('only RGB profiles are kept', async () => {
  for (const space of ['CMYK', 'GRAY']) {
    const icc = await profile(undefined, space);
    for (const file of [await jpeg(), await png(), await webp()]) {
      const kind = kindOf(file);
      const out = await addMeta(file, kind, { icc });
      assert.ok(has(out, 'ICC_PROFILE') || has(out, 'iCCP') || has(out, 'ICCP'));
      assert.equal((await readMeta(out, kind)).icc, null, `${space} ${kind}`);
    }
  }
  assert.equal((await readMeta(corpus('odd-cmyk.jpg'), 'jpeg')).icc, null);
  assert.notEqual((await readMeta(corpus('odd-p3.jpg'), 'jpeg')).icc, null);
});

test('a damaged or enormous PNG profile is left out', async () => {
  const iccp = (z: Buffer) => pngChunk('iCCP', Buffer.concat([latin('x\0\0'), z]));
  const base = await png();
  const whole = deflateSync(await profile());
  for (const z of [latin('not deflate at all'), whole.subarray(0, whole.length >> 1), deflateSync(Buffer.alloc(40_000_000))]) {
    assert.equal((await readMeta(inPng(base, iccp(z)), 'png')).icc, null);
  }
});

test('a profile over 16 MB is left out of every format', async () => {
  for (const file of [await jpeg(), await png(), await webp()]) {
    const kind = kindOf(file);
    for (const [size, kept] of [[16_000_000, true], [16_000_001, false]] as const) {
      const big = await addMeta(file, kind, { icc: await profile(size) });
      assert.equal((await readMeta(big, kind)).icc?.length, kept ? size : undefined, `${kind} ${size}`);
    }
  }
});

test('only pictures stored without loss are called lossless', async () => {
  const lossless = async (file: Buffer) => (await readMeta(file, kindOf(file))).lossless;
  assert.deepEqual([await lossless(await png()), await lossless(await webp({ lossless: true })), await lossless(await webp()), await lossless(await jpeg())], [true, true, false, false]);
});

test('PNG colour chunks are carried to PNG only', async () => {
  const gama = pngChunk('gAMA', Buffer.from([0, 0, 0xb1, 0x8f]));
  const chrm = pngChunk('cHRM', Buffer.alloc(32, 1));
  const source = inPng(await png(), gama, chrm);
  const { pngColour } = await readMeta(source, 'png');
  assert.deepEqual(Buffer.from(pngColour!), Buffer.concat([gama, chrm]));
  const out = await addMeta(await png(), 'png', { icc: null, pngColour });
  assert.deepEqual(Buffer.from(out), source);
  for (const file of [await jpeg(), await webp()]) {
    assert.deepEqual(await addMeta(file, kindOf(file), { icc: null, pngColour }), new Uint8Array(file));
  }
  // sRGB and a profile must not both be present.
  const srgb = pngChunk('sRGB', Buffer.from([0]));
  const both = await addMeta(await png(), 'png', { icc: await profile(), pngColour: Buffer.concat([srgb, gama]) });
  assert.ok(!has(both, 'sRGB') && has(both, 'gAMA') && has(both, 'iCCP'));
  // Only colour chunks are ever written from pngColour.
  const sneaky = await addMeta(await png(), 'png', { icc: null, pngColour: pngChunk('tEXt', latin('a\0PLANTED')) });
  clean(sneaky);
  assert.equal((await readMeta(await png(), 'png')).pngColour, null);
});

test('addMeta writes orientation, and a WebP header with the right size and alpha', async () => {
  const see = sharp({ create: { width: 33, height: 21, channels: 4, background: { r: 9, g: 8, b: 7, alpha: 0.5 } } });
  const files: [Buffer, boolean][] = [
    [await see.clone().webp({ lossless: true }).toBuffer(), true],
    [await see.clone().webp().toBuffer(), true],
    [await sharp(corpus('photo-goose.jpg')).resize(33, 21).webp().toBuffer(), false],
    [await sharp(corpus('photo-goose.jpg')).resize(33, 21).webp({ lossless: true }).toBuffer(), false],
  ];
  for (const [file, alpha] of files) {
    const out = await addMeta(file, 'webp', { icc: await profile(), orientation: 6 });
    const header = webpChunks(out)[0]!;
    assert.equal(header.type, 'VP8X');
    assert.equal(header.data[0], 0x20 | 0x08 | (alpha ? 0x10 : 0));
    assert.deepEqual([header.data.readUIntLE(4, 3) + 1, header.data.readUIntLE(7, 3) + 1], [33, 21]);
    assert.equal(Buffer.from(out).readUInt32LE(4), out.length - 8);
    const m = await sharp(out).metadata();
    assert.equal(m.orientation, 6);
    assert.equal(m.hasAlpha, alpha);
    assert.deepEqual(await pixels(out), await pixels(file));
  }
  for (const file of [await jpeg(), await png()]) {
    const out = await addMeta(file, kindOf(file), { icc: null, orientation: 8 });
    assert.equal((await sharp(out).metadata()).orientation, 8);
    assert.deepEqual(await pixels(out), await pixels(file));
    assert.deepEqual(await addMeta(file, kindOf(file), { icc: null, orientation: 1 }), new Uint8Array(file));
  }
});

test('animation is noticed', async () => {
  assert.equal((await readMeta(corpus('odd-animated.webp'), 'webp')).animated, true);
  assert.equal((await readMeta(corpus('odd-lossy.webp'), 'webp')).animated, false);
  const frames = (n: number) => pngChunk('acTL', Buffer.from([0, 0, 0, n, 0, 0, 0, 0]));
  const actl = frames(2);
  assert.equal((await readMeta(inPng(await png(), actl), 'png')).animated, true);
  assert.equal((await readMeta(await png(), 'png')).animated, false);
  // One frame doesn't move, and after the pixels it is too late to say there are more.
  const plain = await png();
  const late = Buffer.concat([plain.subarray(0, -12), actl, plain.subarray(-12)]);
  for (const still of [inPng(plain, frames(1)), inPng(plain, frames(0)), late]) {
    assert.equal((await readMeta(still, 'png')).animated, false);
    // A still picture has no use for frames, which could hide something.
    assert.deepEqual(Buffer.from(stripPrivate(still, 'png')), Buffer.from(stripPrivate(plain, 'png')));
  }
  assert.equal((await readMeta(await jpeg(), 'jpeg')).animated, false);
});

test('chunks with a wrong checksum are still removed', async () => {
  clean(stripPrivate(inPng(await png(), badCrc('tEXt', latin('a\0PLANTED'))), 'png'));
});

test('readSize is right for every test picture', async () => {
  for (const f of pictures) {
    const b = corpus(f);
    const m = await sharp(b).metadata();
    // The CMYK picture's own profile is 960 KB and comes first, so its size is out of reach.
    const expected = f === 'odd-cmyk.jpg' ? null : { width: m.width, height: m.height };
    assert.deepEqual(readSize(b.subarray(0, 256 * 1024), kindOf(b)), expected, f);
  }
});

test('readSize gives null when the size is not in the first 256 KB', async () => {
  const filler = Array.from({ length: 5 }, () => segment(0xe1, Buffer.alloc(60_000)));
  const late = inJpeg(await jpeg(), ...filler);
  assert.equal(readSize(late, 'jpeg'), null);
  assert.equal(readSize(late.subarray(0, 256 * 1024), 'jpeg'), null);
  assert.equal(readSize(new Uint8Array(), 'jpeg'), null);
  assert.equal(readSize(latin('text'), 'png'), null);
  assert.equal(readSize((await webp()).subarray(0, 20), 'webp'), null);
});

async function samples(): Promise<[Kind, Buffer][]> {
  const icc = await profile(70_000);
  return [
    ['jpeg', await dirtyJpeg(6)], ['png', await dirtyPng(6)], ['webp', await dirtyWebp(6)],
    ['jpeg', Buffer.from(await addMeta(await jpeg(), 'jpeg', { icc }))],
    ['png', Buffer.from(await addMeta(await png(), 'png', { icc }))],
    ['webp', corpus('odd-animated.webp')],
    ['webp', await webp({ lossless: true })],
  ];
}

async function survive(kind: Kind, bytes: Uint8Array) {
  const only = (e: unknown) => assert.ok(e instanceof DamagedError, `${kind}: ${e}`);
  readSize(bytes.subarray(0, 256 * 1024), kind);
  try { clean(stripPrivate(bytes, kind)); } catch (e) { only(e); }
  await readMeta(bytes, kind).catch(only);
  await addMeta(bytes, kind, { icc: Uint8Array.of(1, 2, 3), orientation: 3 }).catch(only);
}

test('damaged input: files cut at every 10%', { timeout: 60_000 }, async () => {
  for (const [kind, file] of await samples()) {
    for (let tenth = 0; tenth < 10; tenth++) await survive(kind, file.subarray(0, Math.floor((file.length * tenth) / 10)));
    for (let cut = 0; cut < 80 && cut < file.length; cut++) await survive(kind, file.subarray(0, cut));
  }
});

test('damaged input: random bytes changed', { timeout: 60_000 }, async () => {
  let seed = 12345;
  const next = (n: number) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % n;
  for (const [kind, file] of await samples()) {
    for (let round = 0; round < 300; round++) {
      const b = Buffer.from(file);
      for (let i = 0; i < 4; i++) {
        const value = [0, 1, 0x7f, 0xff, next(256)][next(5)]!;
        b[next(round % 2 ? b.length : Math.min(200, b.length))] = value;
      }
      // Changed bytes may rename a chunk, so only the kind of failure is checked here.
      const only = (e: unknown) => assert.ok(e instanceof DamagedError, `${kind} ${round}: ${e}`);
      readSize(b, kind);
      try { stripPrivate(b, kind); } catch (e) { only(e); }
      await readMeta(b, kind).catch(only);
      await addMeta(b, kind, { icc: Uint8Array.of(1, 2, 3), orientation: 3 }).catch(only);
    }
  }
});

test('nothing rides along in blocks that should be empty or short', async () => {
  clean(stripPrivate(inJpeg(await jpeg(), segment(0xc8, latin('PLANTED-JPG-MARKER'))), 'jpeg'));
  const file = await png();
  const padded = Buffer.concat([file.subarray(0, file.length - 12), pngChunk('IEND', latin('PLANTED-IEND'))]);
  assert.deepEqual(stripPrivate(padded, 'png'), new Uint8Array(file));
  const animated = corpus('odd-animated.webp');
  const chunks = webpChunks(animated).map((c) =>
    riffChunk(c.type, c.type === 'ANIM' ? Buffer.concat([c.data, latin('PLANTED-ANIM')]) : c.data));
  clean(stripPrivate(riff(...chunks), 'webp'));
});

test('only the first PNG profile is unpacked', { timeout: 20_000 }, async () => {
  const bomb = pngChunk('iCCP', Buffer.concat([latin('x\0\0'), deflateSync(Buffer.alloc(20_000_000))]));
  const started = performance.now();
  assert.equal((await readMeta(inPng(await png(), ...Array<Buffer>(200).fill(bomb)), 'png')).icc, null);
  assert.ok(performance.now() - started < 3000);
});
