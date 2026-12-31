// Damaged files through the whole pipeline. FUZZ_MINUTES=10 runs longer, with new damage each time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import * as fc from 'fast-check';
import { JobError, runJob } from '../../src/engine/job.ts';
import type { Settings } from '../../src/engine/types.ts';
import { newCodec } from '../core/helpers.ts';

const dir = 'test/corpus/';
const LIMITS = { maxPixels: 24_000_000, maxBytes: 40_000_000 };
const FILES = 10_000;
const minutes = Number(process.env.FUZZ_MINUTES ?? 0);

// Even over the whole file: fc.double would put nearly everything on the first byte.
const spot = fc.integer({ min: 0, max: 2 ** 30 - 1 }).map((n) => n / 2 ** 30);
const byte = fc.nat(255);
const bases = readdirSync(dir).filter((f) => f !== 'pages' && f !== 'SOURCES.md').sort()
  .map((name) => ({ name, bytes: new Uint8Array(readFileSync(dir + name)) }))
  .filter(({ bytes }) => bytes.length < (minutes ? 150_000 : 25_000));
const plan = fc.record({
  base: fc.nat(bases.length - 1),
  repair: fc.boolean(),
  format: fc.constantFrom<Settings['format']>('same', 'jpeg', 'png', 'webp'),
  quality: fc.integer({ min: 1, max: 100 }),
  maxEdge: fc.option(fc.integer({ min: 1, max: 400 })),
  how: fc.oneof(
    fc.record({ t: fc.constant('change' as const), near: fc.boolean(), edits: fc.array(fc.tuple(spot, byte), { minLength: 1, maxLength: 20 }) }),
    fc.record({ t: fc.constant('cut' as const), at: spot }),
    fc.record({ t: fc.constant('swap' as const), a: spot, b: spot, n: fc.integer({ min: 1, max: 4096 }) }),
  ),
});
type Plan = typeof plan extends fc.Arbitrary<infer T> ? T : never;

/** Correct PNG checksums, so damage gets past the first look. */
function repairPng(b: Uint8Array): void {
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  for (let at = 8; at + 12 <= b.length;) {
    const size = v.getUint32(at);
    if (at + 12 + size > b.length) return;
    v.setUint32(at + 8 + size, crc32(b.subarray(at + 4, at + 8 + size)));
    at += 12 + size;
  }
}

function damage({ base, how, repair }: Plan): Uint8Array | null {
  const source = bases[base]!.bytes;
  let b = source.slice();
  if (how.t === 'change') for (const [p, v] of how.edits) b[Math.floor(p * (how.near ? Math.min(700, b.length) : b.length))] = v;
  else if (how.t === 'cut') b = b.slice(0, Math.floor(how.at * b.length));
  else {
    const n = Math.min(how.n, b.length >> 1), p = Math.floor(how.a * (b.length - n)), q = Math.floor(how.b * (b.length - n));
    const [x, y] = [b.slice(p, p + n), b.slice(q, q + n)];
    b.set(y, p);
    b.set(x, q);
  }
  if (repair && b[0] === 0x89) repairPng(b);
  return Buffer.compare(b, source) ? b : null;   // null: nothing was damaged
}

test('no damaged file crashes the pipeline or takes long', async () => {
  let codec = await newCodec();
  const end = Date.now() + minutes * 60_000;
  const problems: string[] = [];
  let ran = 0, opened = 0;
  for (let seed = minutes ? Date.now() % 2 ** 31 : 20270101; ran < FILES || Date.now() < end; seed++) {
    for (const p of await fc.sample(plan, { seed, numRuns: 2_000 })) {
      const bytes = damage(p);
      if (!bytes) continue;
      if (!minutes && ran >= FILES) break;
      ran++;
      const start = performance.now();
      const result = await runJob(codec, bytes, p, LIMITS, () => {}).then(() => 'ok', (e: unknown) => (e instanceof JobError ? e.code : String(e)));
      const took = performance.now() - start;
      if (result === 'ok') opened++;
      if (codec.dead || /^(crashed|out-of-memory|\w*Error)/.test(result) || took > 5_000) {
        mkdirSync('build/crashes', { recursive: true });
        writeFileSync(`build/crashes/${seed}-${ran}-${bases[p.base]!.name}`, bytes);
        problems.push(`seed ${seed}, file ${ran}, ${bases[p.base]!.name}, ${p.how.t}, ${p.format} ${p.quality}: ${result} in ${Math.round(took)} ms`);
        codec = await newCodec();
      }
    }
  }
  assert.deepEqual(problems, []);
  assert.ok(ran >= FILES, `only ${ran} files were damaged`);
  assert.ok(opened > ran / 50, `only ${opened} of ${ran} opened, so the damage never got deep`);
});
