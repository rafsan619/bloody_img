import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import * as fc from 'fast-check';
import { Pool, peakBytes } from '../../src/engine/pool.ts';
import type { FromWorker, ToWorker, WorkerLike } from '../../src/engine/protocol.ts';
import type { FailCode, Kind, Result, Settings } from '../../src/engine/types.ts';

type Job = Extract<ToWorker, { t: 'job' }>;
type Message = (e: MessageEvent<FromWorker>) => void;
type Failure = (e: ErrorEvent) => void;

// Checked by tsc only: the browser's own Worker can be handed to the pool as it is.
type Assert<T extends true> = T;
export type RealWorkerFits = Assert<Worker extends WorkerLike ? true : false>;

class Fake implements WorkerLike {
  sent: ToWorker[] = [];
  terminated = false;
  onerror: Failure | null = null;
  // Remembered after the pool lets go, to imitate messages already on their way.
  #handler: Message | null = null;
  #current: Message | null = null;
  get onmessage() { return this.#current; }
  set onmessage(h) { this.#current = h; if (h) this.#handler = h; }
  postMessage(m: ToWorker) {
    assert.ok(!this.terminated, 'posted to a terminated worker');
    this.sent.push(m);
  }
  terminate() { this.terminated = true; }
  get jobs() { return this.sent.filter((m): m is Job => m.t === 'job'); }
  get job() { return this.jobs.at(-1)!; }
  say(data: FromWorker) { this.#handler!({ data } as MessageEvent<FromWorker>); }
  ready() { this.say({ t: 'ready' }); }
  done(id = this.job.id, width = 1) { this.say({ t: 'done', id, result: result(width) }); }
  fail(code: FailCode, id = this.job.id) { this.say({ t: 'fail', id, code }); }
  crash() { this.onerror?.({ message: 'boom' } as ErrorEvent); }
}

const result = (width: number): Result => ({ bytes: new Uint8Array(1), kind: 'jpeg', width, height: 1, notes: [] });
const settings = (quality = 80): Settings => ({ format: 'same', quality, maxEdge: null });
const file = new Blob(['x']);
const small = { pixels: 1e6, kind: 'jpeg' as Kind };

let clock = 0;
/** Time passing as usual: the clock and the timers move together, a second at a time. */
function tick(ms: number) {
  for (let left = ms; left > 0; left -= 1000) {
    const step = Math.min(left, 1000);
    clock += step;
    mock.timers.tick(step);
  }
}
beforeEach(() => { clock = 0; mock.timers.enable({ apis: ['setTimeout'] }); });
afterEach(() => { mock.restoreAll(); mock.timers.reset(); });

function setup(o: { size?: number; memoryBudget?: number } = {}) {
  const workers: Fake[] = [];
  const log: string[] = [];
  const hooks: { done?: (id: number) => void; fail?: (id: number) => void } = {};
  const pool = new Pool({
    makeWorker: () => { const w = new Fake(); workers.push(w); return w; },
    module: {} as WebAssembly.Module,
    size: o.size ?? 1,
    memoryBudget: o.memoryBudget ?? 1e9,
    limits: { maxPixels: 48e6, maxBytes: 150e6 },
    now: () => clock,
    events: {
      onStage: (id, s) => log.push(`stage ${id} ${s}`),
      onDone: (id) => { log.push(`done ${id}`); hooks.done?.(id); },
      onFail: (id, code) => { log.push(`fail ${id} ${code}`); hooks.fail?.(id); },
    },
  });
  const add = (id: number, estimate = small, quality?: number) => pool.add(id, file, settings(quality), estimate);
  const live = () => workers.filter((w) => !w.terminated);
  return { pool, workers, log, hooks, add, live };
}

/** The picture id is not on the wire, so jobs are told apart by their quality setting. */
const quality = (w: Fake) => w.job.settings.quality;

test('peakBytes is 12, 17 and 21 bytes per pixel, and the file twice', () => {
  assert.equal(peakBytes(1000, 'jpeg', 0), 12_000);
  assert.equal(peakBytes(1000, 'png', 0), 17_000);
  assert.equal(peakBytes(1000, 'webp', 500), 22_000);
});

test('no worker is made until there is work', () => {
  const t = setup({ size: 4 });
  assert.equal(t.workers.length, 0);
  t.pool.cancel(1);
  t.pool.replaceAll([]);
  assert.equal(t.workers.length, 0);
});

test('a worker gets init, and its job only after ready', () => {
  const t = setup();
  t.add(7);
  const w = t.workers[0];
  assert.deepEqual(w.sent.map((m) => m.t), ['init']);
  w.ready();
  w.ready();
  assert.deepEqual(w.sent.map((m) => m.t), ['init', 'job']);
  w.say({ t: 'stage', id: w.job.id, stage: 'saving' });
  w.done();
  assert.deepEqual(t.log, ['stage 7 saving', 'done 7']);
});

test('never more than size at once', () => {
  const t = setup({ size: 2 });
  for (let i = 1; i <= 5; i++) t.add(i, small, i);
  assert.equal(t.workers.length, 2);
  const order: number[] = [];
  for (const w of t.workers) { w.ready(); order.push(quality(w)); }
  for (let i = 0; i < 3; i++) {
    const w = t.workers[i % 2];
    w.done();
    order.push(quality(w));
  }
  assert.deepEqual(order, [1, 2, 3, 4, 5], 'first in, first out');
  assert.equal(t.workers.length, 2);
});

test('memory is estimated from the format asked for, and from the file size', () => {
  const lives = (format: Settings['format'], bytes: number) => {
    const t = setup({ size: 2, memoryBudget: 300e6 });
    for (const id of [1, 2]) {
      const f = new Blob(['x']);
      Object.defineProperty(f, 'size', { value: bytes });
      t.pool.add(id, f, { ...settings(), format }, { pixels: 10e6, kind: 'jpeg' });
    }
    return t.live().length;
  };
  assert.equal(lives('same', 0), 2); // 120 MB each
  assert.equal(lives('jpeg', 0), 2);
  assert.equal(lives('png', 0), 1); // 170 MB each
  assert.equal(lives('webp', 0), 1);
  assert.equal(lives('same', 15e6), 2); // 150 MB each
  assert.equal(lives('same', 15.1e6), 1);
});

test('memory budget: a job over the budget gets a fresh worker, which is ended afterwards', () => {
  const t = setup({ size: 2, memoryBudget: 50e6 });
  t.add(1);
  t.workers[0].ready();
  t.workers[0].done();
  t.add(2, { pixels: 5e6, kind: 'jpeg' }); // 60 MB
  assert.ok(t.workers[0].terminated, 'not one that has worked before');
  t.add(3);
  assert.equal(t.workers.length, 2, 'alone');
  t.workers[1].ready();
  t.workers[1].done();
  assert.ok(t.workers[1].terminated);
  t.workers[2].ready();
  t.workers[2].done();
  assert.deepEqual(t.log, ['done 1', 'done 2', 'done 3']);
});

test('memory budget: two big WebP jobs run one after the other', () => {
  const t = setup({ size: 2, memoryBudget: 300e6 });
  const big = { pixels: 12e6, kind: 'webp' as Kind };
  t.add(1, big);
  t.add(2, big);
  t.add(3);
  assert.equal(t.workers.length, 1, 'the small job does not overtake the one waiting for memory');
  t.workers[0].ready();
  t.workers[0].done();
  for (const w of t.live()) w.ready();
  assert.equal(t.live().length, 2, 'the second big job and the small one now fit together');
  assert.deepEqual(t.log, ['done 1']);
});

test('memory budget: a job over the budget still runs, alone', () => {
  const t = setup({ size: 2, memoryBudget: 50e6 });
  t.add(1, { pixels: 20e6, kind: 'webp' });
  t.add(2);
  assert.equal(t.workers.length, 1);
  t.workers[0].ready();
  assert.equal(t.workers[0].jobs.length, 1);
  t.workers[0].done();
  t.live()[0].ready();
  t.live()[0].done();
  assert.deepEqual(t.log, ['done 1', 'done 2']);
});

test('cancel: a waiting job disappears with no event', () => {
  const t = setup();
  t.add(1, small, 1);
  t.add(2, small, 2);
  t.add(3, small, 3);
  t.pool.cancel(2);
  const w = t.workers[0];
  w.ready();
  w.done();
  assert.equal(quality(w), 3);
  w.done();
  assert.deepEqual(t.log, ['done 1', 'done 3']);
});

test('cancel: a running job ends its worker and the next one completes', () => {
  const t = setup();
  t.add(1);
  t.add(2);
  const [old] = t.workers;
  old.ready();
  t.pool.cancel(1);
  assert.ok(old.terminated);
  assert.equal(t.workers.length, 2);
  t.workers[1].ready();
  t.workers[1].done();
  assert.deepEqual(t.log, ['done 2']);
});

test('cancel: a job not yet sent keeps the starting worker', () => {
  const t = setup();
  t.add(1, small, 1);
  t.pool.cancel(1);
  t.add(2, small, 2);
  assert.equal(t.workers.length, 1);
  t.workers[0].ready();
  assert.deepEqual(t.workers[0].jobs.map((j) => j.settings.quality), [2]);
});

test('no stale results: replaceAll ends busy workers and old messages are ignored', () => {
  const t = setup({ size: 2 });
  t.add(1, small, 10);
  t.add(2, small, 10);
  t.add(3, small, 10);
  const old = [...t.workers];
  for (const w of old) w.ready();
  const oldRuns = old.map((w) => w.job.id);
  t.pool.replaceAll([1, 2, 3].map((id) => ({ id, file, settings: settings(20), estimate: small })));
  assert.ok(old.every((w) => w.terminated));
  old[0].say({ t: 'stage', id: oldRuns[0], stage: 'saving' });
  old[0].done(oldRuns[0]);
  old[1].fail('damaged', oldRuns[1]);
  old[1].crash();
  assert.deepEqual(t.log, []);
  const fresh = t.live();
  assert.equal(fresh.length, 2);
  for (const w of fresh) { w.ready(); assert.equal(quality(w), 20); assert.ok(!oldRuns.includes(w.job.id)); }
});

test('no stale results: a late message for an earlier run on the same worker is ignored', () => {
  const t = setup();
  t.add(1);
  const w = t.workers[0];
  w.ready();
  const first = w.job.id;
  w.done();
  t.add(1);
  assert.notEqual(w.job.id, first);
  w.done(first);
  assert.deepEqual(t.log, ['done 1']);
  w.done();
  assert.deepEqual(t.log, ['done 1', 'done 1']);
});

test('adding a running id again replaces the old run', () => {
  const t = setup();
  t.add(1, small, 10);
  t.workers[0].ready();
  t.add(1, small, 20);
  assert.ok(t.workers[0].terminated);
  t.workers[1].ready();
  assert.equal(quality(t.workers[1]), 20);
  t.workers[1].done();
  assert.deepEqual(t.log, ['done 1']);
});

test('a crash loses one job', () => {
  const t = setup();
  t.add(1);
  t.add(2);
  t.workers[0].ready();
  t.workers[0].crash();
  assert.deepEqual(t.log, ['fail 1 crashed']);
  assert.ok(t.workers[0].terminated);
  t.workers[1].ready();
  t.workers[1].done();
  assert.deepEqual(t.log, ['fail 1 crashed', 'done 2']);
});

for (const code of ['crashed', 'out-of-memory'] as const) {
  test(`a crash that reports itself (${code}) replaces the worker`, () => {
    const t = setup();
    t.add(1);
    t.add(2);
    t.workers[0].ready();
    t.workers[0].fail(code);
    assert.ok(t.workers[0].terminated);
    t.workers[1].ready();
    t.workers[1].done();
    assert.deepEqual(t.log, [`fail 1 ${code}`, 'done 2']);
  });
}

test('an ordinary failure keeps the worker', () => {
  const t = setup();
  t.add(1);
  t.add(2);
  t.workers[0].ready();
  t.workers[0].fail('damaged');
  t.workers[0].done();
  assert.equal(t.workers.length, 1);
  assert.deepEqual(t.log, ['fail 1 damaged', 'done 2']);
});

test('stuck job: times out after 20 s plus 3 s per megapixel, counted from sending', () => {
  const t = setup();
  t.add(1);
  t.add(2, { pixels: 4e6, kind: 'jpeg' });
  tick(5_000);
  t.workers[0].ready();
  tick(22_999);
  assert.deepEqual(t.log, []);
  tick(1);
  assert.deepEqual(t.log, ['fail 1 timed-out']);
  assert.ok(t.workers[0].terminated);
  t.workers[1].ready();
  t.workers[1].say({ t: 'stage', id: t.workers[1].job.id, stage: 'saving' });
  tick(31_999);
  assert.equal(t.log.length, 2);
  tick(1);
  assert.equal(t.log.at(-1), 'fail 2 timed-out');
});

test('stuck job: a finished job leaves no timer behind', () => {
  const t = setup();
  t.add(1);
  t.workers[0].ready();
  t.workers[0].done();
  tick(1_000_000);
  assert.deepEqual(t.log, ['done 1']);
  assert.ok(!t.workers[0].terminated);
});

test('stuck job: a timer that fires before the clock says so waits for the rest', () => {
  const t = setup();
  t.add(1);
  t.workers[0].ready();
  mock.timers.tick(23_000);
  assert.deepEqual(t.log, []);
  tick(23_000);
  assert.deepEqual(t.log, ['fail 1 timed-out']);
});

test('memory is given back: a worker that did a job above 128 MB is replaced', () => {
  const t = setup();
  t.add(1, { pixels: 6.2e6, kind: 'webp' }); // 130 MB
  t.add(2, { pixels: 10.5e6, kind: 'jpeg' }); // 126 MB
  t.add(3);
  t.workers[0].ready();
  t.workers[0].done();
  assert.ok(t.workers[0].terminated);
  assert.equal(t.workers.length, 2);
  t.workers[1].ready();
  t.workers[1].done();
  assert.equal(t.workers.length, 2);
  assert.equal(t.workers[1].jobs.length, 2);
});

describe('a worker that cannot start', () => {
  const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const failed = (list: number[]) => list.map((i) => `fail ${i} crashed`);

  test('dies before ready once: the picture goes to the next worker, ahead of the others', () => {
    const t = setup();
    t.add(1, small, 1);
    t.add(2, small, 2);
    t.workers[0].crash();
    assert.ok(t.workers[0].terminated);
    t.workers[1].ready();
    assert.equal(quality(t.workers[1]), 1);
    t.workers[1].done();
    assert.equal(quality(t.workers[1]), 2);
    t.workers[1].done();
    assert.deepEqual(t.log, ['done 1', 'done 2']);
  });

  test('three failed starts and no worker left: everything waiting fails and it stops', () => {
    const t = setup({ size: 2 });
    for (const i of ids(1, 5)) t.add(i);
    for (let i = 0; i < 3; i++) t.workers[i].crash();
    assert.deepEqual(t.log, [], 'the fourth worker is still starting');
    assert.ok(!t.workers[3].terminated);
    t.workers[3].crash();
    assert.deepEqual([...t.log].sort(), failed(ids(1, 5)));
    assert.equal(t.workers.length, 4);
    assert.equal(t.live().length, 0);
  });

  test('a later add tries afresh', () => {
    const t = setup();
    t.add(1);
    for (let i = 0; i < 3; i++) t.workers[i].crash();
    t.add(2);
    t.workers[3].crash();
    t.workers[4].ready();
    t.workers[4].done();
    assert.deepEqual(t.log, ['fail 1 crashed', 'done 2']);
  });

  test('ready resets the count', () => {
    const t = setup();
    t.add(1);
    t.add(2);
    t.workers[0].crash();
    t.workers[1].crash();
    t.workers[2].ready();
    t.workers[2].fail('crashed');
    t.workers[3].crash();
    t.workers[4].crash();
    t.workers[5].ready();
    t.workers[5].done();
    assert.deepEqual(t.log, ['fail 1 crashed', 'done 2']);
  });

  for (const [size, limits] of [[1, 3], [4, 2]]) {
    test(`500 jobs with silent workers all end within ${limits} start limit(s), size ${size}`, () => {
      const t = setup({ size });
      for (const i of ids(1, 500)) t.add(i);
      tick(29_999);
      assert.equal(t.log.length, 0);
      tick(1);
      for (let i = 1; i < limits; i++) tick(30_000);
      assert.equal(t.log.length, 500);
      assert.equal(new Set(t.log).size, 500);
      assert.ok(t.log.every((line) => line.endsWith('crashed')));
      assert.equal(t.live().length, 0);
      assert.ok(t.workers.length <= 2 * size + 2);
    });
  }

  test('three crashes while the first worker is still loading lose no job', () => {
    const t = setup({ size: 4 });
    for (const i of ids(1, 500)) t.add(i);
    for (const i of [1, 2, 3]) t.workers[i].crash();
    assert.ok(!t.workers[0].terminated);
    for (let round = 0; t.log.length < 500 && round < 500; round++) {
      for (const w of t.live()) {
        w.ready(); // ignored the second time
        if (w.jobs.length) w.done();
      }
    }
    assert.deepEqual([...t.log].sort(), ids(1, 500).map((i) => `done ${i}`).sort());
  });

  for (const how of ['add', 'replaceAll'] as const) {
    test(`a later batch through ${how} tries new workers again`, () => {
      const t = setup({ size: 2 });
      const batch = (list: number[]) => how === 'add'
        ? list.forEach((i) => t.add(i))
        : t.pool.replaceAll(list.map((id) => ({ id, file, settings: settings(), estimate: small })));
      for (const i of ids(1, 4)) t.add(i);
      const healthy = t.workers[1];
      healthy.ready();
      for (const w of [0, 2, 3]) t.workers[w].crash();
      t.add(5); // while there is work, the pool stays as it is
      assert.equal(t.workers.length, 4);
      for (let i = 0; i < 5; i++) healthy.done();
      assert.equal(t.log.length, 5);
      batch([6, 7]);
      assert.equal(t.workers.length, 5);
    });
  }

  test('size 2 with one silent and one healthy worker loses no job', () => {
    const t = setup({ size: 2 });
    for (const i of ids(1, 12)) t.add(i);
    const healthy = t.workers[1];
    healthy.ready();
    for (let i = 0; i < 6; i++) { tick(20_000); healthy.done(); }
    assert.equal(t.workers.length, 4, 'after three failed starts it makes no more beside a healthy one');
    for (let i = 0; i < 20 && healthy.jobs.length > t.log.length; i++) healthy.done();
    assert.deepEqual([...t.log].sort(), ids(1, 12).map((i) => `done ${i}`).sort());
  });

  test('losing the healthy worker after that starts new ones, with three fresh tries', () => {
    const t = setup({ size: 2 });
    for (const i of ids(1, 4)) t.add(i, { pixels: 15e6, kind: 'jpeg' });
    const healthy = t.workers[1];
    healthy.ready();
    for (const w of [0, 2, 3]) t.workers[w].crash();
    assert.equal(t.workers.length, 4);
    healthy.crash();
    assert.deepEqual(t.log, ['fail 2 crashed']);
    t.live()[0].crash();
    t.live()[0].ready();
    assert.equal(t.log.length, 1);
  });

  test('cannot be made beside a healthy worker: the rest waits for it', () => {
    const log: string[] = [];
    const workers: Fake[] = [];
    const pool = new Pool({
      makeWorker: () => {
        if (workers.length) throw new Error('no memory');
        workers.push(new Fake());
        return workers[0];
      },
      module: {} as WebAssembly.Module,
      size: 2, memoryBudget: 1e9, limits: { maxPixels: 48e6, maxBytes: 1 },
      events: { onStage() {}, onDone: (id) => log.push(`done ${id}`), onFail: (id) => log.push(`fail ${id}`) },
    });
    pool.add(1, file, settings(), small);
    workers[0].ready();
    for (const i of ids(2, 6)) pool.add(i, file, settings(), small);
    for (let i = 0; i < 6; i++) workers[0].done();
    assert.deepEqual(log, ids(1, 6).map((i) => `done ${i}`));
  });

  test('onFail may cancel, add and replace while everything is failing', () => {
    const t = setup();
    for (const i of ids(1, 4)) t.add(i);
    t.hooks.fail = (id) => {
      if (id === 1) { t.pool.cancel(2); t.add(5); }
      if (id === 3) t.pool.replaceAll([{ id: 6, file, settings: settings(), estimate: small }]);
    };
    for (let i = 0; i < 3; i++) t.workers[i].crash();
    assert.deepEqual(t.log, ['fail 1 crashed', 'fail 3 crashed']);
    t.live()[0].ready();
    t.live()[0].done();
    assert.equal(t.log.at(-1), 'done 6');
  });

  test('dies while idle: no event and no restart without work', () => {
    const t = setup();
    t.add(1);
    t.pool.cancel(1);
    t.workers[0].crash();
    assert.ok(t.workers[0].terminated);
    assert.equal(t.workers.length, 1);
    assert.deepEqual(t.log, []);
  });

  test('cannot be made at all: every job fails', () => {
    const log: string[] = [];
    const pool = new Pool({
      makeWorker: () => { throw new Error('blocked'); },
      module: {} as WebAssembly.Module,
      size: 2, memoryBudget: 1e9, limits: { maxPixels: 1, maxBytes: 1 },
      events: { onStage() {}, onDone() {}, onFail: (id, code) => log.push(`${id} ${code}`) },
    });
    pool.replaceAll([1, 2, 3].map((id) => ({ id, file, settings: settings(), estimate: small })));
    assert.deepEqual(log, ['1 crashed', '2 crashed', '3 crashed']);
  });
});

describe('memory kept by idle workers', () => {
  const webp = (megabytes: number) => ({ pixels: (megabytes * 1e6) / 21, kind: 'webp' as Kind });

  test('idle workers are ended until the next job fits', () => {
    const t = setup({ size: 4, memoryBudget: 300e6 });
    for (let i = 1; i <= 3; i++) t.add(i, webp(96));
    for (const w of [...t.workers]) { w.ready(); w.done(); }
    assert.equal(t.live().length, 3);
    t.add(4, webp(120));
    assert.equal(t.live().length, 2);
    t.add(5, webp(96));
    assert.equal(t.live().length, 2, 'the other warm worker is reused');
    assert.equal(t.workers.length, 3);
  });

  test('a reused worker counts as the larger of what it holds and the new job', () => {
    const t = setup({ size: 2, memoryBudget: 150e6 });
    t.add(1, webp(100));
    t.workers[0].ready();
    t.workers[0].done();
    t.add(2, webp(40));
    t.add(3, webp(60));
    assert.equal(t.workers.length, 1, '100 held and 60 more do not fit');
    t.workers[0].done();
    assert.equal(t.workers[0].jobs.length, 3);
  });

  test('a worker holding more than the whole budget is not reused for a small job', () => {
    const t = setup({ memoryBudget: 50e6 });
    t.add(1, webp(100));
    t.workers[0].ready();
    t.workers[0].done();
    t.add(2, webp(10));
    assert.ok(t.workers[0].terminated);
    assert.equal(t.workers.length, 2);
  });

  test('a ready idle worker is preferred to one still starting', () => {
    const t = setup({ size: 2 });
    t.add(1);
    t.add(2);
    t.pool.cancel(1);
    t.pool.cancel(2);
    t.workers[1].ready(); // the second one made, and neither has done a job
    t.add(3, small, 3);
    assert.equal(quality(t.workers[1]), 3);
  });
});

describe('a frozen page or a sleeping computer', () => {
  /** The clock runs on while no timer fires. */
  const sleep = (ms: number) => { clock += ms; };

  test('a time limit that fires late is given once more', () => {
    const t = setup();
    t.add(1);
    t.workers[0].ready();
    sleep(3_600_000);
    tick(23_000);
    assert.deepEqual(t.log, []);
    tick(22_999);
    assert.deepEqual(t.log, []);
    tick(1);
    assert.deepEqual(t.log, ['fail 1 timed-out']);
  });

  test('only once', () => {
    const t = setup();
    t.add(1);
    t.workers[0].ready();
    for (let i = 0; i < 2; i++) { sleep(3_600_000); tick(23_000); }
    assert.deepEqual(t.log, ['fail 1 timed-out']);
  });

  test('a few seconds late is not sleep', () => {
    const t = setup();
    t.add(1);
    t.workers[0].ready();
    sleep(4_000);
    tick(23_000);
    assert.deepEqual(t.log, ['fail 1 timed-out']);
  });

  test('the start limit is given once more too', () => {
    const t = setup();
    t.add(1);
    sleep(3_600_000);
    tick(30_000);
    assert.equal(t.workers.length, 1);
    assert.ok(!t.workers[0].terminated);
    tick(30_000);
    assert.equal(t.workers.length, 2);
  });
});

describe('details', () => {
  test('without now, the limits follow the real clock', () => {
    mock.method(performance, 'now', () => clock);
    const log: string[] = [];
    const w = new Fake();
    const pool = new Pool({
      makeWorker: () => w,
      module: {} as WebAssembly.Module,
      size: 1, memoryBudget: 1e9, limits: { maxPixels: 48e6, maxBytes: 1 },
      events: { onStage() {}, onDone() {}, onFail: (id, code) => log.push(`${id} ${code}`) },
    });
    pool.add(1, file, settings(), small);
    w.ready();
    tick(23_000);
    assert.deepEqual(log, ['1 timed-out']);
  });

  test('a large job that fails also gives its memory back', () => {
    const t = setup();
    t.add(1, { pixels: 20e6, kind: 'webp' });
    t.workers[0].ready();
    t.workers[0].fail('damaged');
    assert.ok(t.workers[0].terminated);
  });

  for (const pixels of [NaN, Infinity, 0, -5]) {
    test(`an estimate of ${pixels} pixels counts as the largest allowed`, () => {
      const t = setup({ size: 2, memoryBudget: 1050e6 });
      t.add(1, { pixels, kind: 'webp' }); // 1,008 MB at 48 million pixels
      t.add(2, { pixels: 3e6, kind: 'webp' });
      assert.equal(t.workers.length, 1);
      t.workers[0].ready();
      tick(163_999);
      assert.deepEqual(t.log, []);
      tick(1);
      assert.equal(t.log[0], 'fail 1 timed-out');
    });
  }

  test('the time limit never exceeds the one for the largest allowed picture', () => {
    const t = setup();
    t.add(1, { pixels: 1e12, kind: 'png' });
    t.workers[0].ready();
    tick(164_000);
    assert.deepEqual(t.log, ['fail 1 timed-out']);
  });

  test('the detail of a failure is passed on', () => {
    const seen: unknown[] = [];
    const w = new Fake();
    const pool = new Pool({
      makeWorker: () => w,
      module: {} as WebAssembly.Module,
      size: 1, memoryBudget: 1e9, limits: { maxPixels: 48e6, maxBytes: 1 }, now: () => clock,
      events: { onStage() {}, onDone() {}, onFail: (...a) => seen.push(a) },
    });
    pool.add(1, file, settings(), small);
    w.ready();
    w.say({ t: 'fail', id: w.job.id, code: 'too-many-pixels', detail: { megapixels: 99 } });
    assert.deepEqual(seen, [[1, 'too-many-pixels', { megapixels: 99 }]]);
  });

  test('the worker is sent the file, the settings and the limits', () => {
    const t = setup();
    t.add(1);
    t.workers[0].ready();
    const { job } = t.workers[0];
    assert.equal(job.file, file);
    assert.deepEqual(job.settings, settings());
    assert.deepEqual(job.limits, { maxPixels: 48e6, maxBytes: 150e6 });
  });

  test('a size below one still works', () => {
    const t = setup({ size: 0 });
    t.add(1);
    assert.equal(t.workers.length, 1);
  });

  test('no timer is left behind by a finished job or an ended worker', () => {
    const pending = new Set<unknown>();
    const set = globalThis.setTimeout;
    const clear = globalThis.clearTimeout;
    mock.method(globalThis, 'setTimeout', (f: () => void, ms: number) => {
      const handle: unknown = set(() => { pending.delete(handle); f(); }, ms);
      pending.add(handle);
      return handle;
    });
    mock.method(globalThis, 'clearTimeout', (handle: ReturnType<typeof set>) => { pending.delete(handle); clear(handle); });
    const t = setup();
    t.add(1);
    assert.equal(pending.size, 1);
    t.workers[0].ready();
    t.pool.cancel(1); // ended while running
    assert.equal(pending.size, 0);
    t.add(2);
    t.workers[1].ready();
    t.workers[1].done(); // kept
    assert.equal(pending.size, 0);
  });
});

describe('events may call back into the pool', () => {
  test('onDone adds a job, which queues behind the waiting ones', () => {
    const t = setup();
    t.add(1, small, 1);
    t.add(2, small, 2);
    t.hooks.done = (id) => { if (id === 1) t.add(3, small, 3); };
    const w = t.workers[0];
    w.ready();
    w.done();
    assert.equal(quality(w), 2);
    w.done();
    assert.equal(quality(w), 3);
    w.done();
    assert.deepEqual(t.log, ['done 1', 'done 2', 'done 3']);
  });

  test('onFail replaces everything', () => {
    const t = setup();
    t.add(1);
    t.add(2);
    t.hooks.fail = () => t.pool.replaceAll([{ id: 3, file, settings: settings(), estimate: small }]);
    t.workers[0].ready();
    t.workers[0].crash();
    t.live()[0].ready();
    t.live()[0].done();
    assert.deepEqual(t.log, ['fail 1 crashed', 'done 3']);
    assert.equal(t.live().length, 1);
  });

  test('a callback that throws does not stall the queue', () => {
    const later: (() => void)[] = [];
    mock.method(globalThis, 'queueMicrotask', (f: () => void) => later.push(f));
    const t = setup();
    t.add(1);
    t.add(2);
    t.hooks.done = () => { throw new Error('screen bug'); };
    t.workers[0].ready();
    t.workers[0].done();
    assert.equal(t.workers[0].jobs.length, 2);
    assert.throws(later[0], /screen bug/);
  });
});

test('every added job ends exactly once, whatever happens', async () => {
  const nat = fc.nat({ max: 1000 });
  const estimate = fc.record({ pixels: fc.integer({ min: 0, max: 30e6 }), kind: fc.constantFrom<Kind>('jpeg', 'png', 'webp') });
  const id = fc.integer({ min: 0, max: 5 });
  const action = fc.oneof(
    { weight: 5, arbitrary: fc.record({ a: fc.constant('add' as const), id, estimate }) },
    { weight: 2, arbitrary: fc.record({ a: fc.constant('cancel' as const), id }) },
    { weight: 1, arbitrary: fc.record({ a: fc.constant('replaceAll' as const), ids: fc.array(id, { maxLength: 4 }), estimate }) },
    { weight: 8, arbitrary: fc.record({ a: fc.constantFrom('ready' as const, 'done' as const, 'stage' as const), w: nat }) },
    { weight: 3, arbitrary: fc.record({ a: fc.constantFrom('fail' as const, 'crash' as const, 'late' as const), w: nat, code: fc.constantFrom<FailCode>('damaged', 'crashed', 'out-of-memory') }) },
    { weight: 2, arbitrary: fc.record({ a: fc.constant('tick' as const), ms: fc.integer({ min: 0, max: 60_000 }) }) },
    { weight: 1, arbitrary: fc.record({ a: fc.constant('break' as const), on: fc.boolean() }) },
    { weight: 1, arbitrary: fc.record({ a: fc.constant('sleep' as const), ms: fc.integer({ min: 0, max: 3_600_000 }) }) },
  );
  const reaction = fc.constantFrom('none', 'none', 'none', 'add', 'cancel', 'replaceAll');

  await fc.assert(fc.property(
    fc.array(action, { minLength: 20, maxLength: 120, size: 'max' }),
    fc.array(reaction, { maxLength: 10, size: 'max' }),
    fc.integer({ min: 1, max: 3 }),
    fc.boolean(),
    (actions, reactions, size, answerWhenDraining) => {
      const workers: Fake[] = [];
      const open = new Map<number, number>(); // id -> token of its current job
      const peaks = new Map<number, number>(); // token -> bytes
      const problems: string[] = [];
      let token = 0;
      let broken = false;
      const budget = 200e6;

      const end = (kind: string, i: number) => {
        if (!open.delete(i)) problems.push(`${kind} for ${i}, which is not open`);
      };
      const job = (i: number, e: { pixels: number; kind: Kind }) => {
        open.set(i, ++token);
        peaks.set(token, peakBytes(e.pixels > 0 ? e.pixels : 48e6, e.kind, file.size));
        return { id: i, file, settings: settings(token), estimate: e };
      };
      const add = (i: number, e = { pixels: 1e6, kind: 'jpeg' as Kind }) => {
        const j = job(i, e); // the earlier job with this id, if any, counts as replaced
        pool.add(j.id, j.file, j.settings, j.estimate);
      };
      const cancel = (i: number) => { open.delete(i); pool.cancel(i); };
      const replaceAll = (ids: number[], e: { pixels: number; kind: Kind }) => {
        open.clear();
        pool.replaceAll(ids.map((i) => job(i, e)));
      };
      const todo = [...reactions]; // the generated array is fast-check's, not ours to empty
      const react = (i: number) => {
        const r = todo.shift();
        if (r === 'add') add(i);
        if (r === 'cancel') cancel((i + 1) % 6);
        if (r === 'replaceAll') replaceAll([i, (i + 1) % 6], { pixels: 1e6, kind: 'png' });
      };

      const pool: Pool = new Pool({
        makeWorker: () => {
          if (broken) throw new Error('blocked');
          const w = new Fake();
          workers.push(w);
          return w;
        },
        module: {} as WebAssembly.Module,
        size, memoryBudget: budget, limits: { maxPixels: 48e6, maxBytes: 150e6 },
        now: () => clock,
        events: {
          onStage: (i) => { if (!open.has(i)) problems.push(`stage for ${i}, which is not open`); },
          onDone: (i, r) => {
            if (open.get(i) !== r.width) problems.push(`stale result for ${i}`);
            end('done', i);
            react(i);
          },
          onFail: (i) => { end('fail', i); react(i); },
        },
      });

      // A worker is busy from the job message until it answers or is ended.
      const answered = new Set<Job>();
      const busy = () => workers.filter((w) => !w.terminated && w.jobs.length && !answered.has(w.job));
      const answer = (w: Fake, send: (j: Job) => void) => {
        const j = w.job;
        answered.add(j);
        send(j);
      };
      const check = () => {
        const live = workers.filter((w) => !w.terminated).length;
        if (live > size) problems.push(`${live} workers, size ${size}`);
        const running = busy();
        const bytes = running.reduce((n, w) => n + peaks.get(w.job.settings.quality)!, 0);
        if (running.length > 1 && bytes > budget) problems.push(`over budget: ${bytes}`);
        // Memory never shrinks, so idle workers count as much as their largest job so far.
        const held = workers.filter((w) => !w.terminated && w.jobs.length)
          .map((w) => Math.max(...w.jobs.map((j) => peaks.get(j.settings.quality)!)));
        const total = held.reduce((n, b) => n + b, 0);
        if (held.length > 1 && total > budget) problems.push(`holding ${total}`);
      };
      const pick = (list: Fake[], n: number) => list[n % list.length];

      for (const x of actions) {
        const live = workers.filter((w) => !w.terminated);
        if (x.a === 'add') add(x.id, x.estimate);
        else if (x.a === 'cancel') cancel(x.id);
        else if (x.a === 'replaceAll') replaceAll(x.ids, x.estimate);
        else if (x.a === 'tick') tick(x.ms);
        else if (x.a === 'sleep') clock += x.ms;
        else if (x.a === 'break') broken = x.on;
        else if (x.a === 'late') {
          if (workers.length) {
            const w = pick(workers, x.w);
            if (w.terminated && w.jobs.length) { w.done(w.job.id, w.job.settings.quality); w.fail(x.code); w.ready(); }
            else for (const j of w.jobs.filter((j) => answered.has(j))) w.done(j.id, j.settings.quality);
          }
        } else if (x.a === 'ready') {
          if (live.length) pick(live, x.w).ready();
        } else if (x.a === 'crash') {
          if (live.length) pick(live, x.w).crash();
        } else {
          const running = busy();
          if (!running.length) continue;
          const w = pick(running, x.w);
          if (x.a === 'stage') w.say({ t: 'stage', id: w.job.id, stage: 'saving' });
          else if (x.a === 'done') answer(w, (j) => w.done(j.id, j.settings.quality));
          else if ('code' in x) answer(w, (j) => w.fail(x.code, j.id));
        }
        check();
      }

      // Drain: either every worker behaves from now on, or none ever answers again.
      broken = false;
      for (let round = 0; open.size && round < 500; round++) {
        if (answerWhenDraining) {
          for (const w of workers.filter((w) => !w.terminated)) w.ready();
          for (const w of busy()) answer(w, (j) => w.done(j.id, j.settings.quality));
        } else tick(200_000);
        check();
      }
      assert.deepEqual(problems, []);
      assert.equal(open.size, 0, 'some jobs never ended');
      assert.ok(workers.length <= 4 * token + 4, 'endless restarts');
      tick(1_000_000);
      assert.deepEqual(problems, []);
    },
  ), { numRuns: 3000 });
});
