import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as fc from 'fast-check';
import jpegJs from 'jpeg-js';
import sharp from 'sharp';

type Exports = {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;
  blood_alloc(size: number, align: number): number;
  blood_free(ptr: number, size: number): void;
  sqt_jpeg(ptr: number, len: number, w: number, h: number, quality: number, smallColour: number, out: number, outLen: number): number;
  sqt_optimise(ptr: number, len: number, out: number, outLen: number): number;
};

const compiled = new WebAssembly.Module(readFileSync('build/try.wasm'));
let live: Exports | undefined;

/** Gives `input` to the module and returns what it writes, or null for nothing. */
function through(input: Uint8Array, room: number, run: (x: Exports, ptr: number, out: number) => number): Uint8Array | null {
  if (!live) {
    live = new WebAssembly.Instance(compiled, {}).exports as unknown as Exports;
    live.__wasm_call_ctors?.();
  }
  const x = live;
  try {
    const size = Math.max(1, input.length);
    const ptr = x.blood_alloc(size, 16) >>> 0;
    const out = x.blood_alloc(room, 16) >>> 0;
    assert.ok(ptr && out, 'no memory');
    new Uint8Array(x.memory.buffer, ptr, input.length).set(input);
    const len = run(x, ptr, out) >>> 0;
    assert.ok(len <= room, `the result needs ${len} bytes, more than ${room}`);
    const made = new Uint8Array(x.memory.buffer, out, len).slice();
    x.blood_free(ptr, size);
    x.blood_free(out, room);
    return len ? made : null;
  } catch (error) {
    live = undefined; // A module that stopped can't be used again.
    throw error;
  }
}

const optimise = (jpeg: Uint8Array) => through(jpeg, jpeg.length + 4096, (x, ptr, out) => x.sqt_optimise(ptr, jpeg.length, out, jpeg.length + 4096));

function save(p: Picture, quality: number, smallColour: boolean): Uint8Array {
  const room = p.rgba.length * 2 + 4096;
  const made = through(p.rgba, room, (x, ptr, out) => x.sqt_jpeg(ptr, p.rgba.length, p.w, p.h, quality, smallColour ? 1 : 0, out, room));
  assert.ok(made, 'the encoder refused the picture');
  return made;
}

type Picture = { w: number; h: number; rgba: Uint8Array };
type Look = (x: number, y: number, w: number, h: number, noise: () => number) => [number, number, number];
const LOOKS: Record<string, Look> = {
  gradient: (x, y, w, h) => [(x * 255) / w, (y * 255) / h, 128],
  noise: (_x, _y, _w, _h, noise) => [noise(), noise(), noise()],
  flat: () => [200, 90, 30],
  checks: (x, y) => ((x / 3 | 0) + (y / 3 | 0)) % 2 ? [0, 0, 0] : [255, 255, 255],
};
const noisyGradient: Look = (x, y, w, h, noise) => [(x * 220) / w + noise() / 8, (y * 220) / h + noise() / 8, 100 + noise() / 8];

function picture(look: Look, w: number, h: number): Picture {
  let state = 7;
  const noise = () => (state = (Math.imul(state, 1103515245) + 12345) >>> 0) >>> 24;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set([...look(x, y, w, h, noise), 255], (y * w + x) * 4);
  return { w, h, rgba };
}

type Table = { start: number; counts: number[]; symbols: number[] };
type Parsed = { tables: Table[]; scanHeader: number; symbols: Int32Array };

/** Reads our JPEG layout strictly and returns every symbol with its extra bits. */
function parse(b: Uint8Array): Parsed {
  const u16 = (at: number) => (b[at]! << 8) | b[at + 1]!;
  assert.equal(u16(0), 0xffd8, 'start marker');
  let at = 2;
  let w = 0, h = 0, sampling = 0;
  const tables: Table[] = [];
  while (u16(at) !== 0xffda) {
    const marker = u16(at), end = at + 2 + u16(at + 2);
    assert.ok(marker > 0xffbf && end < b.length, `segment at ${at}`);
    if (marker === 0xffc0) [h, w, sampling] = [u16(at + 5), u16(at + 7), b[at + 11]!];
    if (marker === 0xffc4) {
      assert.equal(b[at + 4], [0, 0x10, 1, 0x11][tables.length], 'order of the tables');
      const table = { start: at, counts: [...b.subarray(at + 5, at + 21)], symbols: [...b.subarray(at + 21, end)] };
      assert.equal(table.counts.reduce((sum, n) => sum + n), table.symbols.length, 'counts match the symbols');
      tables.push(table);
    }
    at = end;
  }
  assert.equal(tables.length, 4);
  const scanHeader = at;
  assert.equal(u16(b.length - 2), 0xffd9, 'end marker');

  const data: number[] = [];
  for (let i = at + 2 + u16(at + 2); i < b.length - 2; i++) {
    data.push(b[i]!);
    if (b[i] === 0xff) assert.equal(b[++i], 0, `a 0 after the 0xff at ${i - 1}`);
    assert.ok(i < b.length - 2, 'stuffing runs into the end marker');
  }

  // Codes by `1 << length | code`, so each length has its own range.
  const lookup = tables.map(({ counts, symbols }) => {
    const codes = new Int16Array(1 << 17).fill(-1);
    let code = 0, next = 0;
    counts.forEach((count, i) => {
      const length = i + 1;
      for (let n = 0; n < count; n++) {
        assert.ok(code < (1 << length) - 1, `no code made only of ones, at length ${length}`);
        codes[(1 << length) | code++] = symbols[next++]!;
      }
      code *= 2;
    });
    return codes;
  });

  let bit = 0;
  const take = () => {
    assert.ok(bit < data.length * 8, 'the scan ends too early');
    return (data[bit >> 3]! >> (7 - (bit++ & 7))) & 1;
  };
  const symbols: number[] = [];
  const read = (table: number) => {
    let key = 1;
    do {
      key = (key << 1) | take();
      assert.ok(key < 1 << 17, 'an unknown code');
    } while (lookup[table]![key]! < 0);
    const symbol = lookup[table]![key]!;
    let extra = 0;
    for (let n = symbol & 15; n > 0; n--) extra = (extra << 1) | take();
    symbols.push((table << 20) | (symbol << 12) | extra);
    return symbol;
  };
  const side = sampling === 0x22 ? 16 : 8;
  const blocks = sampling === 0x22 ? [0, 0, 0, 0, 2, 2] : [0, 2, 2];
  for (let unit = Math.ceil(w / side) * Math.ceil(h / side); unit > 0; unit--) for (const table of blocks) {
    read(table);
    for (let place = 1; place < 64;) {
      const symbol = read(table + 1);
      if (symbol === 0) break;
      place += (symbol >> 4) + 1;
      assert.ok(place <= 64, 'a block runs past its end');
    }
  }
  assert.ok(data.length * 8 - bit < 8, 'nothing after the last block');
  while (bit < data.length * 8) assert.equal(take(), 1, 'the last byte is filled with ones');
  return { tables, scanHeader, symbols: Int32Array.from(symbols) };
}

/** Everything that must be true of a result, short of opening it. */
function checkResult(before: Uint8Array, after: Uint8Array): void {
  assert.ok(after.length <= before.length, `${after.length} is bigger than ${before.length}`);
  const [a, b] = [parse(before), parse(after)];
  assert.ok(Buffer.from(a.symbols.buffer).equals(Buffer.from(b.symbols.buffer)), 'same symbols and extra bits');
  assert.deepEqual(after.subarray(0, 177), before.subarray(0, 177), 'same header');
  assert.deepEqual(after.subarray(b.scanHeader, b.scanHeader + 14), before.subarray(a.scanHeader, a.scanHeader + 14), 'same scan header');
  if (Buffer.from(after).equals(before)) return;
  b.tables.forEach(({ counts, symbols }, i) => {
    assert.equal(counts[15], 0, 'codes stay within 15 bits');
    const used = new Set(b.symbols.filter((s) => s >> 20 === i).map((s) => (s >> 12) & 255));
    assert.deepEqual([...symbols].sort((p, q) => p - q), [...used].sort((p, q) => p - q), 'exactly the symbols in use');
  });
}

async function checkPixels(before: Uint8Array, after: Uint8Array): Promise<void> {
  const [a, b] = await Promise.all([before, after].map((bytes) => sharp(bytes).raw().toBuffer()));
  assert.ok(a!.equals(b!), 'same pixels in sharp');
  const [c, d] = [before, after].map((bytes) => Buffer.from(jpegJs.decode(bytes, { useTArray: true }).data));
  assert.ok(c!.equals(d!), 'same pixels in jpeg-js');
}

for (const [name, look] of Object.entries(LOOKS)) for (const [w, h] of [[1, 1], [8, 8], [17, 33], [200, 150]] as const) {
  test(`${name} ${w}x${h}: same picture, never bigger`, async () => {
    const p = picture(look, w, h);
    for (const quality of [1, 50, 80, 100]) for (const smallColour of [true, false]) {
      const before = save(p, quality, smallColour);
      const after = optimise(before);
      assert.ok(after, `refused at quality ${quality}`);
      checkResult(before, after);
      await checkPixels(before, after);
    }
  });
}

test('really helps', async () => {
  const before = save(picture(noisyGradient, 200, 150), 80, true);
  const after = optimise(before);
  assert.ok(after && after.length < before.length, `${after?.length} against ${before.length}`);
  checkResult(before, after);
  await checkPixels(before, after);
});

test('damaged files are refused or keep every symbol, and never stop the module', async () => {
  const good = [true, false].flatMap((smallColour) => [
    save(picture(noisyGradient, 24, 24), 90, smallColour),
    save(picture(LOOKS.noise!, 40, 17), 60, smallColour),
    save(picture(LOOKS.gradient!, 1, 1), 50, smallColour),
  ]);
  let accepted = 0, refused = 0;
  const hit = fc.record({
    // The size and the code tables, or anywhere at all.
    at: fc.oneof(fc.integer({ min: 158, max: 640 }), fc.nat(1_000_000)),
    value: fc.oneof(fc.nat(255), fc.constantFrom(0, 0xff)),
  });
  const cut = fc.option(fc.tuple(fc.nat(1_000_000), fc.nat(40), fc.boolean()), { freq: 4 });
  await fc.assert(fc.property(fc.nat(good.length - 1), fc.array(hit, { minLength: 1, maxLength: 3 }), cut, (which, hits, gap) => {
    let bad: Uint8Array = good[which]!.slice();
    for (const { at, value } of hits) bad[at % bad.length] = value;
    if (gap) {
      const from = gap[0] % bad.length;
      bad = new Uint8Array(Buffer.concat([bad.subarray(0, from), bad.subarray(from + gap[1]), Uint8Array.from(gap[2] ? [0xff, 0xd9] : [])]));
    }
    const after = optimise(bad);
    if (!after) return void refused++;
    accepted++;
    checkResult(bad, after);
  }), { seed: 20270101, numRuns: 30_000 });
  assert.ok(accepted > 500 && refused > 500, `${accepted} accepted, ${refused} refused`);
});
