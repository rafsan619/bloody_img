// The piece between the screen and the pool, with pretend workers.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rawPng } from '../core/helpers.ts';
import type { FromWorker, ToWorker, WorkerLike } from '../../src/engine/protocol.ts';
import type { Settings } from '../../src/engine/types.ts';
import { createEngine } from '../../src/ui/engine.ts';

const S = (quality: number): Settings => ({ format: 'same', quality, maxEdge: null });
const picture = (name: string, from = 'odd-turned-1.jpg') => new File([readFileSync(`test/corpus/${from}`)], name);
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r)); };

// A run that is still held would keep its time limit ticking, and the test with it.
const made: ReturnType<typeof createEngine>[] = [];
afterEach(() => { for (const e of made.splice(0)) e.rerunAll([]); });

/** Workers that answer at once, unless told to hold. Notes every job it is given. */
function rig(phone = false, module: Promise<WebAssembly.Module> = Promise.resolve({} as WebAssembly.Module)) {
  const seen: string[] = [], log: string[] = [], held: (() => void)[] = [];
  const state = { hold: false, live: 0, most: 0 };
  class Fake implements WorkerLike {
    onmessage: WorkerLike['onmessage'] = null;
    onerror: WorkerLike['onerror'] = null;
    constructor() { state.live++; state.most = Math.max(state.most, state.live); }
    terminate() { state.live--; this.onmessage = null; }
    #say(data: FromWorker) { this.onmessage?.({ data } as MessageEvent<FromWorker>); }
    postMessage(m: ToWorker) {
      if (m.t === 'init') return void setTimeout(() => this.#say({ t: 'ready' }));
      seen.push(`${(m.file as File).name}@${m.settings.quality}`);
      const answer = () => this.#say({ t: 'done', id: m.id, result: { bytes: new Uint8Array(m.settings.quality), kind: 'jpeg', width: 1, height: 1, notes: [] } });
      if (state.hold) held.push(answer); else setTimeout(answer);
    }
  }
  const engine = createEngine(module, () => new Fake(), phone, 4);
  made.push(engine);
  engine.events = { onStage() {}, onDone: (id, r) => log.push(`${id}:${r.bytes.length}`), onFail: (id, code) => log.push(`${id}:${code}`) };
  return { engine, seen, log, held, state };
}

test('limits are the ones in the design', () => {
  const [pc, phone] = [rig().engine, rig(true).engine];
  assert.deepEqual([pc.phone, pc.maxFiles, pc.limits], [false, 500, { maxPixels: 48_000_000, maxBytes: 150_000_000 }]);
  assert.deepEqual([phone.phone, phone.maxFiles, phone.limits], [true, 50, { maxPixels: 24_000_000, maxBytes: 40_000_000 }]);
});

test('pictures run in the order they came', async () => {
  const { engine, seen, log } = rig(true);
  for (let i = 1; i <= 5; i++) engine.add(i, picture(`${i}.jpg`), S(80));
  await settle();
  assert.deepEqual(seen, ['1.jpg@80', '2.jpg@80', '3.jpg@80', '4.jpg@80', '5.jpg@80']);
  assert.deepEqual(log, ['1:80', '2:80', '3:80', '4:80', '5:80']);
});

test('a phone uses one worker, a computer up to one fewer than its threads', async () => {
  for (const [phone, most] of [[true, 1], [false, 3]] as const) {
    const { engine, state } = rig(phone);
    state.hold = true;
    for (let i = 1; i <= 8; i++) engine.add(i, picture(`${i}.jpg`), S(80));
    await settle();
    assert.equal(state.most, most);
  }
});

test('pictures too big to share the memory run one at a time', async () => {
  // 40 megapixels each, so two would need more than a computer's 1 GB.
  const big = (name: string) => new File([rawPng(8000, 5000, null) as Uint8Array<ArrayBuffer>], name);
  // Its size sits behind a very long profile, so it counts as the largest allowed.
  const unknown = (name: string) => picture(name, 'odd-cmyk.jpg');
  for (const make of [big, unknown]) {
    const { engine, state, held } = rig();
    state.hold = true;
    for (let i = 1; i <= 3; i++) engine.add(i, make(`${i}`), S(80));
    await settle();
    assert.equal(held.length, 1, make.name);
  }
});

test('resting ends the workers that have nothing to do', async () => {
  const { engine, state } = rig();
  for (let i = 1; i <= 3; i++) engine.add(i, picture(`${i}.jpg`), S(80));
  await settle();
  assert.ok(state.live > 0);
  engine.rest();
  assert.equal(state.live, 0);
});

test('cancelled while its size is still being read: it never runs', async () => {
  const { engine, seen, log } = rig();
  engine.add(1, picture('a.jpg'), S(80));
  engine.add(2, picture('b.jpg'), S(80));
  engine.cancel(1);
  await settle();
  assert.deepEqual(seen, ['b.jpg@80']);
  assert.deepEqual(log, ['2:80']);
});

test('new settings replace everything, running or waiting, with no old result', async () => {
  const { engine, seen, log, held, state } = rig();
  const files = [1, 2, 3, 4, 5, 6].map((id) => ({ id, file: picture(`${id}.jpg`) }));
  state.hold = true;
  for (const f of files) engine.add(f.id, f.file, S(80));
  await settle();
  state.hold = false;
  engine.rerunAll(files.map((f) => ({ ...f, settings: S(40) })));
  for (const late of held) late();
  engine.rerunAll(files.map((f) => ({ ...f, settings: S(20) })));
  await settle();
  assert.deepEqual(log.sort(), ['1:20', '2:20', '3:20', '4:20', '5:20', '6:20']);
  assert.ok(!seen.some((s) => s.endsWith('@40')), 'settings nobody waited for should not run');
});

test('adding a picture again replaces its earlier run', async () => {
  const { engine, log } = rig();
  const file = picture('a.jpg');
  engine.add(1, file, S(80));
  engine.add(1, file, S(30));
  await settle();
  assert.deepEqual(log, ['1:30']);
});

test('a file that cannot be read still gets its turn, and does not hold up the rest', async () => {
  const { engine, seen } = rig();
  const gone = picture('gone.jpg');
  gone.slice = () => ({ arrayBuffer: () => Promise.reject(new Error('moved')) }) as unknown as Blob;
  engine.add(1, gone, S(80));
  engine.add(2, picture('b.jpg'), S(80));
  await settle();
  assert.deepEqual(seen, ['gone.jpg@80', 'b.jpg@80']);
});

test('pictures added before the module is in wait for it', async () => {
  let give = (_: WebAssembly.Module) => {};
  const { engine, seen } = rig(false, new Promise((r) => { give = r; }));
  engine.add(1, picture('a.jpg'), S(80));
  await settle();
  assert.deepEqual(seen, []);
  give({} as WebAssembly.Module);
  await engine.ready;
  await settle();
  assert.deepEqual(seen, ['a.jpg@80']);
});

test('ready fails when the module cannot load', async () => {
  const { engine } = rig(false, Promise.reject(new Error('offline')));
  await assert.rejects(engine.ready, /offline/);
});
