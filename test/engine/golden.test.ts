// The exact bytes each test picture turns into. Blood and Clang have both had
// faults that changed results without a word, and this would show one. When a
// change is meant: UPDATE_GOLDEN=1 node --test test/engine/golden.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { runJob } from '../../src/engine/job.ts';
import type { Settings } from '../../src/engine/types.ts';
import { newCodec } from '../core/helpers.ts';

const FILE = 'test/engine/golden.json';
const LIMITS = { maxPixels: 48_000_000, maxBytes: 150_000_000 };
const WAYS: Record<string, Settings> = {
  same: { format: 'same', quality: 80, maxEdge: null },
  'webp 500': { format: 'webp', quality: 80, maxEdge: 500 },
  'jpeg 90 300': { format: 'jpeg', quality: 90, maxEdge: 300 },
};

test('every picture still gives exactly the same bytes', async () => {
  const codec = await newCodec();
  const now: Record<string, Record<string, string>> = {};
  for (const name of readdirSync('test/corpus').filter((f) => /\.(jpg|png|webp)$/.test(f)).sort()) {
    const bytes = new Uint8Array(readFileSync(`test/corpus/${name}`));
    now[name] = {};
    for (const [way, settings] of Object.entries(WAYS)) {
      const out = await runJob(codec, bytes, settings, LIMITS, () => {}).then((r) => r.bytes, (e: { code: string }) => new TextEncoder().encode(e.code));
      now[name][way] = createHash('sha256').update(out).digest('hex').slice(0, 16);
    }
  }
  if (process.env.UPDATE_GOLDEN === '1') writeFileSync(FILE, JSON.stringify(now, null, 1) + '\n');
  assert.deepEqual(now, JSON.parse(readFileSync(FILE, 'utf8')));
});
