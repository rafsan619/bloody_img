// One picture from start to finish, with the real module.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mock, test } from 'node:test';
import { PNG } from 'pngjs';
import sharp from 'sharp';
import { ssim } from 'ssim.js';
import type { Codec } from '../../src/core/codec.ts';
import { JobError, runJob } from '../../src/engine/job.ts';
import type { FailCode, Kind, Limits, Settings, Stage } from '../../src/engine/types.ts';
import { outName } from '../../src/files/names.ts';
import { alphaPicture, newCodec, rawPng, toPng } from '../core/helpers.ts';
import { corpus, inPng, pngChunk, tiff } from '../files/fixtures.ts';

const KINDS: Kind[] = ['png', 'jpeg', 'webp'];
const LIMITS: Limits = { maxPixels: 48e6, maxBytes: 150e6 };
const shared = await newCodec();

const settings = (s: Partial<Settings> = {}): Settings => ({ format: 'same', quality: 80, maxEdge: null, ...s });
const run = (bytes: Uint8Array, s: Partial<Settings> = {}, codec: Codec = shared, l = LIMITS) =>
  runJob(codec, bytes, settings(s), l, () => {});

const fails = (code: FailCode, megapixels?: number) => (e: unknown) => {
  assert.ok(e instanceof JobError, String(e));
  assert.equal(e.code, code);
  if (megapixels !== undefined) assert.equal(Math.round(e.detail!.megapixels!), megapixels);
  return true;
};

/** Stored pixels, always RGBA. */
async function rgba(bytes: Uint8Array) {
  const { data, info } = await sharp(bytes, { ignoreIcc: true }).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
}
const photo = (name: string, w: number, h: number) => sharp(corpus(`photo-${name}.jpg`)).resize(w, h, { fit: 'fill' });
const goose = (w: number, h: number) => photo('goose', w, h);

test('screenshot shrinks', async () => {
  for (const f of readdirSync('test/corpus').filter((f) => f.startsWith('screen-'))) {
    const from = corpus(f);
    const { bytes, kind, width, height, notes } = await run(from);
    assert.ok(bytes.length < from.length * 0.98, `${f}: ${bytes.length} of ${from.length}`);
    assert.deepEqual([kind, width, height, notes], ['png', 1280, 800, []], f);
    const [a, b] = [await rgba(from), await rgba(bytes)];
    assert.ok(ssim(a, b, { downsample: false }).mssim > 0.99, f);
  }
});

test('photo in PNG', async () => {
  const from = await photo('flowers', 300, 260).png({ compressionLevel: 1 }).toBuffer();
  const made = await run(from, { quality: 99 });
  assert.deepEqual(made.notes, ['looks-like-photo']);
  assert.deepEqual((await rgba(made.bytes)).data, (await rgba(from)).data);
  // One that can't get smaller is kept, and still says so.
  assert.deepEqual((await run(made.bytes, { quality: 99 })).notes, ['kept', 'looks-like-photo']);
  // At 100 nobody asked for fewer colours.
  assert.deepEqual((await run(from, { quality: 100 })).notes, []);
});

test('only a big PNG is called a photo', async () => {
  const flowers = await photo('flowers', 300, 260).png().toBuffer();
  const smooth = new Uint8Array(1000 * 700 * 4);
  for (let i = 0; i < 7e5; i++) {
    const [x, y] = [i % 1000, Math.floor(i / 1000)];
    smooth.set([100 + x / 12, 120 + y / 9, 140 + (x + y) / 20, 255], i * 4);
  }
  // Both have too many colours for a palette, which the module reports the same way.
  const open = [flowers, toPng(1000, 700, smooth)].map((b) => shared.open(b, 48e6));
  for (const p of open) { assert.equal(p.encode('webp', 80).info.looksLikePhoto, true); p.free(); }
  const noted = async (b: Uint8Array, format: Settings['format']) => (await run(b, { format })).notes.includes('looks-like-photo');
  assert.deepEqual([await noted(flowers, 'png'), await noted(flowers, 'webp')], [true, false]);
  assert.equal(await noted(toPng(1000, 700, smooth), 'same'), false);
  const webp = await sharp(flowers).webp({ quality: 60 }).toBuffer();
  assert.deepEqual((await run(webp)).notes, ['kept']);
});

test('a photo that fits in 256 colours is still called one, while JPEG would be much smaller', async () => {
  for (const name of ['goose', 'jellyfish', 'coin', 'tokyo']) {
    const from = await photo(name, 1000, 660).png().toBuffer();
    const open = shared.open(from, 48e6);
    assert.equal(open.encode('png', 80).info.method, 'reduced-palette', name);
    open.free();
    const made = await run(from);
    assert.deepEqual(made.notes, ['looks-like-photo'], name);
    assert.ok((await run(from, { format: 'jpeg' })).bytes.length < made.bytes.length / 2, name);
    assert.deepEqual((await run(from, { format: 'webp' })).notes, [], name);
  }
  // Near 100 the two can be equally large, so there is nothing to suggest.
  const ship = await photo('ship', 1000, 660).png().toBuffer();
  assert.deepEqual([(await run(ship, { quality: 89 })).notes, (await run(ship, { quality: 95 })).notes], [['looks-like-photo'], []]);
});

test('no screenshot is called a photo, even with photos in it', async () => {
  const mixed = ['unseen-photo-cards.png', 'unseen-photo-badge.png', 'unseen-slide.png', 'unseen-hero.png'].filter((f) => existsSync(`test/corpus/${f}`));
  for (const f of ['screen-photo-page.png', ...mixed]) for (const quality of [40, 80, 89]) assert.deepEqual((await run(corpus(f), { quality })).notes, [], `${f} at ${quality}`);
});

test('a photo with clear parts says what JPEG would do to them', async () => {
  const cut = async (alpha: number) => {
    const { data, width, height } = await rgba(await photo('flowers', 300, 260).png().toBuffer());
    for (let i = 3; i < 4000; i += 4) data[i] = alpha;
    return toPng(width, height, new Uint8Array(data.buffer));
  };
  assert.deepEqual((await run(await cut(0))).notes, ['looks-like-clear-photo']);
  assert.deepEqual((await run(await cut(200), { maxEdge: 200 })).notes, ['looks-like-clear-photo']);
  // A PNG that could hold clear parts but has none is an ordinary photo.
  assert.deepEqual((await run(await cut(255))).notes, ['looks-like-photo']);
});

for (const [f, expected] of [['unseen-gradients.png', false], ['unseen-photo-text.png', true]] as const) {
  test(`${f} is ${expected ? '' : 'not '}called a photo`, { skip: !existsSync(`test/corpus/${f}`) }, async () => {
    assert.equal((await run(corpus(f))).notes.includes('looks-like-photo'), expected);
  });
}

test('quality 100 is exact in PNG and WebP', async () => {
  const pictures = [toPng(64, 48, alphaPicture(64, 48)), corpus('screen-icons.png'), await goose(90, 60).png().toBuffer()];
  for (const from of pictures) for (const format of ['png', 'webp'] as const) {
    const [a, b] = [await rgba(from), await rgba((await run(from, { format, quality: 100 })).bytes)];
    // Colour under a fully clear pixel is wiped, and can't be seen.
    for (let i = 0; i < a.data.length; i += 4) if (a.data[i + 3] === 0) a.data.fill(0, i, i + 4);
    assert.deepEqual(b, a, format);
  }
});

test('losing colours is never a loss of size too', async () => {
  // Smooth in one direction: far smaller whole than with dithered colours.
  const px = new Uint8Array(1000 * 100 * 4);
  for (let i = 0; i < 1e5; i++) { const x = i % 1000; px.set([x >> 2, 255 - (x >> 2), (x >> 1) & 255, 255], i * 4); }
  const from = toPng(1000, 100, px);
  for (const format of ['png', 'webp'] as const) {
    const [some, all] = [await run(from, { format }), await run(from, { format, quality: 100 })];
    assert.deepEqual(some.bytes, all.bytes, format);
  }
});

test('kept', async () => {
  const pictures = [corpus('screen-photo-page.png'), corpus('screen-chart.png'), corpus('photo-goose.jpg'), corpus('screen-table.png')];
  for (const [i, from] of pictures.entries()) {
    const s = { quality: 80, format: i === 3 ? 'webp' as const : 'same' as const };
    const once = await run(from, s);
    assert.ok(!once.notes.includes('kept'), `picture ${i}`);
    const twice = await run(once.bytes, s);
    assert.deepEqual(twice.notes, ['kept'], `picture ${i}`);
    assert.deepEqual(twice.bytes, once.bytes, `picture ${i}`);
    assert.deepEqual([twice.kind, twice.width, twice.height], [once.kind, once.width, once.height]);
  }
});

test('less than 2% smaller is not worth a new file', async () => {
  const { bytes } = await run(corpus('screen-table.png'));
  const at = Buffer.from(bytes).indexOf('IDAT') - 4;
  const data = bytes.subarray(at + 8, bytes.length - 16);
  /** The same file, longer by 12 bytes for each extra piece its pixels are cut into. */
  const longer = (share: number) => {
    const pieces = Math.round((bytes.length * share) / 12);
    const step = Math.ceil(data.length / (pieces + 1));
    const cut = Array.from({ length: Math.ceil(data.length / step) }, (_, i) => pngChunk('IDAT', data.subarray(i * step, (i + 1) * step)));
    return Buffer.concat([bytes.subarray(0, at), ...cut, bytes.subarray(bytes.length - 12)]);
  };
  const [near, far] = [longer(0.015), longer(0.03)];
  const kept = await run(near);
  assert.deepEqual([kept.notes, kept.bytes.length], [['kept'], near.length]);
  const made = await run(far);
  assert.deepEqual(made.notes, []);
  assert.ok(made.bytes.length <= bytes.length);
});

test('resized is never swapped back', async () => {
  const from = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#357' } }).png({ palette: true }).toBuffer();
  // An even picture is a handful of bytes, so give the smaller one more to say.
  const lined = toPng(40, 40, alphaPicture(40, 40).map((v, i) => (i % 4 === 3 ? 255 : (i >> 2) % 2 ? 255 : 0)));
  const small = (await run(lined)).bytes;
  const made = await run(small, { maxEdge: 39 });
  assert.deepEqual([made.width, made.height], [39, 39]);
  assert.ok(made.bytes.length > small.length, 'the test needs a file that grows');
  assert.deepEqual(made.notes, ['bigger-than-original']);
  const other = await run(from, { maxEdge: 20 });
  assert.deepEqual([other.width, (await sharp(other.bytes).metadata()).width], [20, 20]);
});

test('grew', async () => {
  const from = await goose(60, 40).jpeg({ quality: 50 }).toBuffer();
  const made = await run(from, { format: 'png' });
  assert.equal(made.kind, 'png');
  assert.ok(made.bytes.length > from.length);
  assert.ok(made.notes.includes('bigger-than-original'));
});

test('crash is reported', async () => {
  type Raw = { blood_alloc(n: number, a: number): number; blood_free(p: number, n: number): void };
  const real = WebAssembly.instantiate;
  let raw!: Raw;
  WebAssembly.instantiate = (async (m: WebAssembly.Module, i: WebAssembly.Imports) => {
    const made = await real(m, i);
    raw = made.exports as unknown as Raw;
    return made;
  }) as unknown as typeof real;
  const codec = await newCodec().finally(() => { WebAssembly.instantiate = real; });
  // Fill the module's memory, then give 16 MB back. The photo needs 48 MB.
  let last = 0;
  for (const n of [512e6, 64e6, 16e6]) for (let p; (p = raw.blood_alloc(n, 16) >>> 0); ) if (n === 16e6) last = p;
  raw.blood_free(last, 16e6);
  await assert.rejects(run(corpus('photo-tokyo.jpg'), {}, codec), fails('out-of-memory'));
  assert.equal(codec.dead, true);
  await assert.rejects(run(corpus('odd-1x1.png'), {}, codec), fails('crashed'));
});

test('kept has no GPS', async () => {
  const from = corpus('odd-gps.jpg');
  assert.ok((await sharp(from).metadata()).exif);
  const { bytes, notes } = await run(from, { quality: 100 });
  assert.deepEqual(notes, ['kept']);
  assert.equal((await sharp(bytes).metadata()).exif, undefined);
  assert.ok(!Buffer.from(bytes).includes('Exif'));
});

test('no details in new files either', async () => {
  for (const format of KINDS) {
    const { bytes, notes } = await run(corpus('odd-gps.jpg'), { format, quality: 30 });
    assert.ok(!notes.includes('kept'), format);
    const { exif, xmp, iptc, comments } = await sharp(bytes).metadata();
    assert.deepEqual([exif, xmp, iptc, comments], [undefined, undefined, undefined, undefined], format);
  }
});

test('name lies', async () => {
  const { kind } = await run(corpus('odd-png-named.jpg'));
  assert.equal(kind, 'png');
  assert.ok(outName('odd-png-named.jpg', kind).endsWith('.png'));
});

test('sideways photos', async () => {
  for (let o = 1; o <= 8; o++) {
    const from = await goose(120, 80).withMetadata({ orientation: o }).jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer();
    const want = await rgba(await sharp(from).rotate().png().toBuffer());
    for (const format of ['same', 'png'] as const) {
      const made = await run(from, { format });
      assert.ok(!made.notes.includes('kept'));
      const got = await rgba(made.bytes);
      assert.deepEqual([made.width, made.height, got.width, got.height], [want.width, want.height, want.width, want.height]);
      const { mssim } = ssim(want, got, { downsample: false });
      assert.ok(mssim >= 0.95, `orientation ${o}, ${format}: SSIM ${mssim}`);
      assert.equal((await sharp(made.bytes).metadata()).orientation, undefined);
    }
  }
});

test('a sideways PNG keeps its tag as PNG, and is turned for other formats', async () => {
  const from = inPng(await goose(120, 80).png({ compressionLevel: 0 }).toBuffer(), pngChunk('eXIf', tiff(6)));
  const same = await run(from, { quality: 100 });
  assert.deepEqual([same.notes, same.width, same.height], [[], 120, 80]);
  assert.equal((await sharp(same.bytes).metadata()).orientation, 6);
  const small = await run(from, { quality: 100, maxEdge: 60 });
  assert.deepEqual([small.width, small.height, (await sharp(small.bytes).metadata()).orientation], [60, 40, 6]);
  const want = await rgba(await sharp(from).rotate().png().toBuffer());
  const webp = await run(from, { format: 'webp', quality: 100 });
  assert.equal((await sharp(webp.bytes).metadata()).orientation, undefined);
  assert.deepEqual(await rgba(webp.bytes), want);
});

test('a kept photo keeps its turning tag and stored size', async () => {
  const from = await goose(120, 80).withMetadata({ orientation: 6 }).jpeg({ quality: 50 }).toBuffer();
  const { bytes, notes, width, height } = await run(from, { quality: 100 });
  assert.deepEqual([notes, width, height], [['kept'], 120, 80]);
  assert.equal((await sharp(bytes).metadata()).orientation, 6);
});

test('P3 stays P3', async () => {
  const from = corpus('odd-p3.jpg');
  const { icc } = await sharp(from).metadata();
  for (const format of KINDS) {
    const made = await run(from, { format, quality: 40 });
    assert.ok(!made.notes.includes('kept'), format);
    assert.deepEqual((await sharp(made.bytes).metadata()).icc, icc, format);
  }
});

test('CMYK profile is dropped', async () => {
  for (const format of KINDS) {
    const { icc, space } = await sharp((await run(corpus('odd-cmyk.jpg'), { format })).bytes).metadata();
    assert.deepEqual([icc, space], [undefined, 'srgb'], format);
  }
});

test('PNG colour chunks go into the new PNG only', async () => {
  const gamma = Buffer.alloc(4);
  gamma.writeUInt32BE(100_000);
  const from = inPng(await goose(90, 60).png({ compressionLevel: 0 }).toBuffer(), pngChunk('gAMA', gamma));
  const has = async (format: Kind) => Buffer.from((await run(from, { format })).bytes).includes(pngChunk('gAMA', gamma));
  assert.deepEqual([await has('png'), await has('jpeg'), await has('webp')], [true, false, false]);
});

test('thin picture', async () => {
  const from = corpus('odd-1x20000.png');
  for (const format of ['png', 'jpeg'] as const) {
    const made = await run(from, { format });
    const { width, height } = await sharp(made.bytes).metadata();
    assert.deepEqual([made.width, made.height, width, height], [1, 20_000, 1, 20_000]);
  }
  await assert.rejects(run(from, { format: 'webp' }), fails('webp-too-long'));
  // Small enough once it is resized.
  const most = await run(from, { format: 'webp', maxEdge: 16_383 });
  assert.equal((await sharp(most.bytes).metadata()).height, 16_383);
  await assert.rejects(run(from, { format: 'webp', maxEdge: 16_384 }), fails('webp-too-long'));
  await assert.rejects(run(toPng(1, 65_536, new Uint8Array(65_536 * 4)), { format: 'jpeg' }), fails('jpeg-too-long'));
});

test('resize', async () => {
  const from = await goose(400, 200).png().toBuffer();
  const size = async (b: Uint8Array, maxEdge: number, format: Settings['format'] = 'same') => {
    const { bytes, width, height } = await run(b, { maxEdge, format });
    const real = await sharp(bytes).metadata();
    assert.deepEqual([real.width, real.height], [width, height]);
    return [width, height];
  };
  for (const format of KINDS) assert.deepEqual(await size(from, 100, format), [100, 50]);
  assert.deepEqual(await size(from, 400), [400, 200]);
  assert.deepEqual(await size(from, 5000), [400, 200]);
  assert.deepEqual(await size(corpus('odd-1x20000.png'), 100), [1, 100]);
  // The longer side is the limit, whichever way up the picture is.
  assert.deepEqual(await size(corpus('odd-turned-6.jpg'), 60), [40, 60]);
});

test('too many pixels', async () => {
  // There is no picture inside, so opening it would say "damaged".
  await assert.rejects(run(rawPng(8000, 7000, null)), fails('too-many-pixels', 56));
  await assert.rejects(run(rawPng(65_536, 65_536, null)), fails('too-many-pixels', 4295));
  await assert.rejects(run(rawPng(100, 101, null), {}, shared, { ...LIMITS, maxPixels: 10_000 }), fails('too-many-pixels', 0));
});

test('files that can\'t be used say why', async () => {
  const ftyp = (brand: string) => Buffer.from(`\0\0\0\x18ftyp${brand}\0\0\0\0mif1${brand}`, 'latin1');
  await assert.rejects(run(ftyp('heic')), fails('heic'));
  await assert.rejects(run(ftyp('avif')), fails('avif'));
  await assert.rejects(run(Buffer.from('just some text, not a picture')), fails('unsupported'));
  await assert.rejects(run(new Uint8Array()), fails('unsupported'));
  const png = corpus('odd-palette.png');
  await assert.rejects(run(png.subarray(0, png.length >> 1)), fails('damaged'));
  await assert.rejects(run(png.subarray(0, 20)), fails('damaged'));
  await assert.rejects(run(png, {}, shared, { ...LIMITS, maxBytes: png.length - 1 }), fails('too-many-bytes'));
  assert.equal((await run(png, {}, shared, { ...LIMITS, maxBytes: png.length })).kind, 'png');
  assert.equal(shared.dead, false);
});

test('moving pictures are kept, without private details', async () => {
  const from = corpus('odd-animated.webp');
  const secret = Buffer.concat([from, Buffer.from('EXTRA after the end')]);
  for (const format of ['same', 'jpeg'] as const) {
    const made = await run(secret, { format, maxEdge: 10 });
    assert.deepEqual([made.notes, made.kind, made.width, made.height], [['animated-kept'], 'webp', 40, 30]);
    assert.deepEqual(Buffer.from(made.bytes), from);
  }
});

test('stages come in order', async () => {
  const stages = async (s: Partial<Settings>) => {
    const seen: Stage[] = [];
    await runJob(shared, corpus('odd-palette.png'), settings(s), LIMITS, (x) => seen.push(x));
    return seen;
  };
  assert.deepEqual(await stages({}), ['opening', 'saving']);
  assert.deepEqual(await stages({ maxEdge: 50 }), ['opening', 'resizing', 'saving']);
});

test('the original is never changed or handed back', async () => {
  const from = new Uint8Array(corpus('odd-gps.jpg'));
  const copy = from.slice();
  for (const quality of [30, 100]) {
    const { bytes } = await run(from, { quality });
    assert.notEqual(bytes.buffer, from.buffer);
    assert.deepEqual(from, copy);
  }
});

/** Random-looking, but the same each time. */
function hash(n: number): number {
  let x = Math.imul(n + 1, 0x9e3779b1);
  x = Math.imul(x ^ (x >>> 15), 0x85ebca6b);
  return (x ^ (x >>> 13)) >>> 0;
}

/** Left half fully clear, hiding noise with plenty of red. The right half is a picture of up to `colours` colours. */
function erased(w: number, h: number, colours: number): Uint8Array {
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (x < w / 2) px.set([200 + (hash(i) % 50), hash(i + 1e5) & 255, hash(i + 2e5) & 255, 0], i * 4);
    else px.set([0, (i % colours) & 255, 255 - ((i % colours) >> 8), 255], i * 4);
  }
  return px;
}

test('colours hidden under clear pixels never reach the new file', async () => {
  const [w, h] = [64, 48];
  const flat = erased(w, h, 100), rich = erased(w, h, 1500);
  const sources: [string, Uint8Array][] = [
    ['few colours', rawPng(w, h, flat)],
    ['many colours', rawPng(w, h, rich)],
    ['WebP', await sharp(rich, { raw: { width: w, height: h, channels: 4 } }).webp({ lossless: true, exact: true }).toBuffer()],
  ];
  for (const [name, from] of sources) {
    const planted = await rgba(from);
    assert.ok(planted.data[0]! >= 200 && planted.data[3] === 0, `${name}: nothing was planted`);
    for (const format of KINDS) for (const quality of [1, 80, 100]) for (const maxEdge of [null, 40]) {
      const label = `${name} to ${format} at ${quality}, ${maxEdge}`;
      const made = await run(from, { format, quality, maxEdge });
      assert.ok(!made.notes.includes('kept'), label);
      const { data, width } = await rgba(made.bytes);
      let clear = 0;
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b, a] = data.subarray(i, i + 4);
        if (format === 'jpeg') {
          // Away from the edge, where JPEG blurs, it has to be plain white.
          if ((i / 4) % width < width / 2 - 16) { clear++; assert.ok(r! > 252 && g! > 252 && b! > 252, `${label}: ${[r, g, b]}`); }
        } else if (a === 0) { clear++; assert.deepEqual([r, g, b], [0, 0, 0], label); }
        // Nothing that can be seen is red, so red could only have leaked.
        else assert.ok(r! < 60, `${label}: ${[r, g, b, a]}`);
      }
      assert.ok(clear > 100, `${label}: ${clear} clear pixels`);
    }
  }
});

/** Noise that can't get smaller, with four clear pixels hiding `hidden`. */
function noisy(hidden: number[]): Buffer {
  const px = new Uint8Array(60 * 60 * 4).map((_, i) => (i % 4 === 3 ? 255 : hash(i) & 255));
  hidden.forEach((red, i) => px.set([red, 7, 7, 0], (100 + i) * 4));
  return Buffer.from(px);
}
const raw60 = { raw: { width: 60, height: 60, channels: 4 as const } };

test('a file with erased colours is never kept', async () => {
  const save = {
    png: (px: Buffer) => sharp(px, raw60).png({ compressionLevel: 9 }).toBuffer(),
    webp: (px: Buffer) => sharp(px, raw60).webp({ lossless: true, exact: true, effort: 6 }).toBuffer(),
  };
  for (const kind of ['png', 'webp'] as const) for (const quality of [80, 100]) {
    // The same colour under every clear pixel says nothing about what was there.
    assert.ok((await run(await save[kind](noisy([255, 255, 255, 255])), { quality })).notes.includes('kept'), kind);
    const from = await save[kind](noisy([255, 255, 254, 255]));
    assert.equal((await rgba(from)).data[102 * 4], 254, 'nothing was planted');
    const made = await run(from, { quality });
    assert.ok(!made.notes.includes('kept'), kind);
    assert.equal(made.notes.includes('bigger-than-original'), made.bytes.length > from.length, kind);
    assert.deepEqual([...(await rgba(made.bytes)).data.subarray(400, 416)], Array(16).fill(0), kind);
    // Ours hides nothing, so it can be kept from now on.
    assert.ok((await run(made.bytes, { quality })).notes.includes('kept'), kind);
  }
});

test('one erased WebP that got bigger says so', async () => {
  const px = noisy([1, 2, 3, 4]);
  // Hardly anything to see, so that sharp's harder working encoder wins.
  for (let i = 0; i < px.length; i += 4) if (px[i + 3]) px.set([(i >> 6) & 255, (i >> 8) & 255, 90], i);
  const from = await sharp(px, raw60).webp({ lossless: true, exact: true, effort: 6 }).toBuffer();
  const made = await run(from, { quality: 100 });
  assert.ok(made.bytes.length > from.length, 'the test needs a file that grows');
  assert.deepEqual(made.notes, ['bigger-than-original']);
});

test('a lossy WebP is still kept: what it hides is not covered', async () => {
  const from = await sharp(noisy([250, 120, 3, 60]), raw60).webp({ quality: 40 }).toBuffer();
  assert.ok((await run(from)).notes.includes('kept'));
});

test('no room in JavaScript is out of memory, not damage', async () => {
  // Cleaning a moving picture ends by copying the new file to a buffer of its own size.
  const full = mock.method(Uint8Array.prototype, 'slice', () => { throw new RangeError('Array buffer allocation failed'); });
  try {
    await assert.rejects(run(corpus('odd-animated.webp')), fails('out-of-memory'));
  } finally {
    full.mock.restore();
  }
});

test('memory stays level over 200 mixed jobs', async () => {
  const codec = await newCodec();
  const png = await goose(400, 300).png().toBuffer();
  const jobs: [Uint8Array, Partial<Settings>, FailCode?][] = [
    [png, { quality: 70 }],
    [png.subarray(0, png.length >> 1), {}, 'damaged'],
    [corpus('odd-1x20000.png'), { format: 'webp' }, 'webp-too-long'],
    [corpus('odd-p3.jpg'), { format: 'webp', maxEdge: 200 }],
    [rawPng(9000, 9000, null), {}, 'too-many-pixels'],
    [toPng(3, 65_537, new Uint8Array(3 * 65_537 * 4)), { format: 'jpeg' }, 'jpeg-too-long'],
    [corpus('odd-turned-5.jpg'), { quality: 50 }],
    // Refused by the encoder itself, with the picture open.
    [png, { quality: 0 }, 'unsupported'],
    [png, { format: 'jpeg', quality: 100 }],
    [Buffer.from('not a picture at all'), {}, 'unsupported'],
  ];
  let early = 0;
  for (let i = 0; i < 200; i++) {
    const [bytes, s, code] = jobs[i % jobs.length]!;
    if (code) await assert.rejects(run(bytes, s, codec), fails(code));
    else await run(bytes, s, codec);
    if (i === 29) early = codec.memoryBytes;
  }
  assert.equal(codec.memoryBytes, early);
});
