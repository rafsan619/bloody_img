// The worker's side of the conversation, in Node, with a small stand-in for `self`.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import type { FromWorker, ToWorker } from '../../src/engine/protocol.ts';
import type { Settings } from '../../src/engine/types.ts';
import { rawPng } from '../core/helpers.ts';
import { corpus } from '../files/fixtures.ts';

const module = await WebAssembly.compile(await readFile(process.env.CORE_WASM ?? 'build/core.wasm'));
const limits = { maxPixels: 48e6, maxBytes: 150e6 };
const settings: Settings = { format: 'same', quality: 80, maxEdge: null };

afterEach(() => mock.restoreAll());

let copies = 0;
/** A fresh worker. Messages out are cloned as a browser would, so what is transferred is gone from the worker. */
async function start(init: WebAssembly.Module | null = module) {
  const said: FromWorker[] = [];
  const handed: Transferable[] = [];
  let heard = () => {};
  const self = {
    onmessage: null as ((e: { data: ToWorker }) => void) | null,
    postMessage(m: FromWorker, { transfer = [] }: { transfer?: Transferable[] } = {}) {
      handed.push(...transfer);
      said.push(structuredClone(m, { transfer: transfer as ArrayBuffer[] }));
      heard();
    },
  };
  Object.assign(globalThis, { self });
  // A new address each time, or Node hands out the same copy.
  await import(`../../src/engine/worker.ts?copy=${++copies}`);
  const until = async (done: (m: FromWorker) => boolean) => {
    while (!said.some(done)) await new Promise<void>((resolve) => { heard = resolve; });
  };
  const send = (m: ToWorker) => self.onmessage!({ data: m });
  const job = async (id: number, file: Blob, s = settings, l = limits) => {
    send({ t: 'job', id, file, settings: s, limits: l });
    await until((m) => (m.t === 'done' || m.t === 'fail') && m.id === id);
    // Anything said twice would come right after.
    await new Promise((resolve) => setImmediate(resolve));
    return said.filter((m) => m.t !== 'ready' && m.id === id);
  };
  if (init) {
    send({ t: 'init', module: init });
    await until((m) => m.t === 'ready');
  }
  return { said, handed, self, send, job };
}
const blob = (b: Uint8Array) => new Blob([b as BlobPart]);

test('ready follows init, once', async () => {
  const w = await start();
  assert.deepEqual(w.said, [{ t: 'ready' }]);
});

test('a job reports its stages and one result, under its own id', async () => {
  const w = await start();
  const said = await w.job(41, blob(corpus('odd-palette.png')), { ...settings, format: 'jpeg', maxEdge: 100 });
  assert.deepEqual(said.map((m) => (m.t === 'stage' ? m.stage : m.t)), ['reading', 'opening', 'resizing', 'saving', 'done']);
  const last = said.at(-1)!;
  assert.ok(last.t === 'done');
  assert.deepEqual([last.result.kind, last.result.width, last.result.height], ['jpeg', 100, 67]);
  assert.deepEqual([...last.result.bytes.subarray(0, 2)], [0xff, 0xd8]);
});

test('the result is handed over, not copied', async () => {
  const w = await start();
  await w.job(1, blob(corpus('odd-palette.png')));
  assert.equal(w.handed.length, 1);
  assert.equal((w.handed[0] as ArrayBuffer).byteLength, 0, 'still in the worker');
});

test('a bad picture is one fail, and the next job still works', async () => {
  const w = await start();
  assert.deepEqual((await w.job(1, blob(rawPng(9000, 9000, null)))).slice(1), [{ t: 'fail', id: 1, code: 'too-many-pixels', detail: { megapixels: 81 } }]);
  assert.deepEqual((await w.job(2, blob(Buffer.from('hello')))).at(-1), { t: 'fail', id: 2, code: 'unsupported', detail: undefined });
  assert.equal((await w.job(3, blob(corpus('odd-1x1.png')))).at(-1)!.t, 'done');
});

test('a file that can\'t be read is one fail', async () => {
  const w = await start();
  const gone = blob(new Uint8Array(9));
  gone.arrayBuffer = () => Promise.reject(new DOMException('moved', 'NotReadableError'));
  assert.deepEqual((await w.job(5, gone)).map((m) => (m.t === 'fail' ? m.code : m.t)), ['stage', 'unreadable']);
  assert.equal((await w.job(6, blob(corpus('odd-1x1.png')))).at(-1)!.t, 'done');
});

test('a file too big for the memory left says so', async () => {
  const w = await start();
  const big = blob(new Uint8Array(9));
  big.arrayBuffer = () => Promise.reject(new RangeError('Array buffer allocation failed'));
  assert.deepEqual((await w.job(5, big)).at(-1), { t: 'fail', id: 5, code: 'out-of-memory', detail: undefined });
});

test('a file over the limit is never read', async () => {
  const w = await start();
  const big = blob(new Uint8Array(101));
  big.arrayBuffer = () => assert.fail('it was read');
  const said = await w.job(1, big, settings, { ...limits, maxBytes: 100 });
  assert.deepEqual(said.at(-1), { t: 'fail', id: 1, code: 'too-many-bytes', detail: undefined });
});

test('a result that can\'t be sent is one fail', async () => {
  const w = await start();
  const send = w.self.postMessage;
  w.self.postMessage = (m, o) => {
    if (m.t === 'done') throw new DOMException('no', 'DataCloneError');
    send(m, o);
  };
  assert.deepEqual((await w.job(1, blob(corpus('odd-1x1.png')))).filter((m) => m.t !== 'stage').map((m) => m.t), ['fail']);
});

test('a job before the module is there is one fail', async () => {
  const w = await start(null);
  assert.deepEqual((await w.job(1, blob(corpus('odd-1x1.png')))).at(-1), { t: 'fail', id: 1, code: 'crashed', detail: undefined });
});

test('a failed init reaches the page as an error', async () => {
  const w = await start(null);
  const thrown = new Promise<() => void>((resolve) => {
    mock.method(globalThis, 'setTimeout', (f: () => void) => resolve(f));
  });
  w.send({ t: 'init', module: {} as WebAssembly.Module });
  // Run by the browser on its own, outside any promise, this ends in onerror.
  assert.throws(await thrown, TypeError);
  assert.deepEqual(w.said, []);
});
