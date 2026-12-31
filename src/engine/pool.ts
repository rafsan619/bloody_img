// Hands pictures to workers, first in, first out, within a memory budget.
// Every added job ends exactly once: done, fail, cancelled or replaced.
import type { FromWorker, WorkerLike } from './protocol.ts';
import type { FailCode, FailDetail, JobEvents, Kind, Limits, Settings } from './types.ts';

// About the most the module was seen to use, by the format it saves.
const BYTES_PER_PIXEL: Record<Kind, number> = { jpeg: 12, png: 17, webp: 21 };
// A worker that has grown past this is ended, the only way to get its memory back.
const RECYCLE_ABOVE = 128e6;
// A new worker that has not said `ready` by now never will.
const START_LIMIT_MS = 30_000;
// After this many failed starts in a row, workers are taken not to start at all.
const FAILED_STARTS = 3;
// A timer this late means the computer slept or the page was frozen, not that a worker hung.
const LATE_MS = 5_000;

/** Memory one job needs. The file itself is there twice: in the worker and in the module. */
export function peakBytes(pixels: number, output: Kind, fileBytes: number): number {
  return pixels * BYTES_PER_PIXEL[output] + 2 * fileBytes;
}

/** `kind` is what the file is now. */
type Estimate = { pixels: number; kind: Kind };
type NewJob = { id: number; file: Blob; settings: Settings; estimate: Estimate };
type Job = {
  id: number; file: Blob; settings: Settings; peak: number; limitMs: number;
  /** Set when workers will not start: the job only waits to be told so. */
  doomed?: boolean;
};
type Slot = {
  worker: WorkerLike;
  ready: boolean;
  job: Job | null;
  /** Number of the run now in the worker, or null while the job has not been sent. */
  run: number | null;
  /** Largest peak sent to this worker. WebAssembly memory never shrinks, so it is still taken. */
  held: number;
  /** The start limit until `ready`, then the time limit of the run. */
  timer: ReturnType<typeof setTimeout> | undefined;
};

export class Pool {
  #makeWorker: () => WorkerLike;
  #module: WebAssembly.Module;
  #size: number;
  #memoryBudget: number;
  #limits: Limits;
  #events: JobEvents;
  #now: () => number;
  #queue: Job[] = [];
  #slots = new Set<Slot>();
  #runs = 0;
  #failedStarts = 0;

  constructor(o: {
    makeWorker(): WorkerLike;
    module: WebAssembly.Module;
    size: number;
    memoryBudget: number;
    limits: Limits;
    events: JobEvents;
    now?(): number;
  }) {
    this.#makeWorker = () => o.makeWorker();
    this.#module = o.module;
    this.#size = Math.max(1, Math.floor(o.size) || 1);
    this.#memoryBudget = o.memoryBudget;
    this.#limits = o.limits;
    this.#events = o.events;
    this.#now = o.now ? () => o.now!() : () => performance.now();
  }

  /** Adding an id that is waiting or running replaces the earlier job, with no event for it. */
  add(id: number, file: Blob, settings: Settings, estimate: Estimate): void {
    this.#retryIfQuiet();
    this.#drop(id);
    this.#enqueue({ id, file, settings, estimate });
    this.#pump();
  }

  cancel(id: number): void {
    this.#drop(id);
    this.#pump();
  }

  replaceAll(jobs: NewJob[]): void {
    this.#retryIfQuiet();
    this.#queue = [];
    for (const slot of this.#slots) this.#abandon(slot);
    for (const job of jobs) {
      this.#drop(job.id);
      this.#enqueue(job);
    }
    this.#pump();
  }

  /** Ends the workers that have nothing to do, the only way to get their memory back. */
  rest(): void {
    for (const slot of this.#slots) if (!slot.job) this.#retire(slot);
  }

  /** A batch that starts from nothing gets new workers another try. */
  #retryIfQuiet(): void {
    if (!this.#queue.length && [...this.#slots].every((slot) => !slot.job)) this.#failedStarts = 0;
  }

  #enqueue({ id, file, settings, estimate }: NewJob): void {
    // With no believable size, assume the largest picture the limits let through.
    const { maxPixels } = this.#limits;
    const pixels = Number.isFinite(estimate.pixels) && estimate.pixels > 0 ? estimate.pixels : maxPixels;
    this.#queue.push({
      id, file, settings,
      peak: peakBytes(pixels, settings.format === 'same' ? estimate.kind : settings.format, file.size),
      limitMs: 20_000 + (3_000 * Math.min(pixels, maxPixels)) / 1e6,
    });
  }

  #drop(id: number): void {
    this.#queue = this.#queue.filter((job) => job.id !== id);
    for (const slot of this.#slots) if (slot.job?.id === id) this.#abandon(slot);
  }

  /** Takes the job off a worker. One that is already working on it can only be ended. */
  #abandon(slot: Slot): void {
    if (slot.run !== null) this.#retire(slot);
    else slot.job = null;
  }

  // Events may call back into the pool, so this reads the state afresh on every turn.
  #pump(): void {
    while (this.#queue.length) {
      const job = this.#queue[0];
      if (job.doomed) {
        this.#queue.shift();
        this.#emit(() => this.#events.onFail(job.id, 'crashed'));
        continue;
      }
      let busy = 0;
      let bytes = 0;
      const idle: Slot[] = [];
      for (const slot of this.#slots) {
        if (slot.job) {
          busy++;
          bytes += Math.max(slot.held, slot.job.peak);
        } else idle.push(slot);
      }
      // The first in line waits for room. Letting smaller ones pass could starve it.
      if (busy >= this.#size || (busy && bytes + job.peak > this.#memoryBudget)) return;

      // A ready worker before a starting one, then the one that has grown most.
      idle.sort((a, b) => Number(b.ready) - Number(a.ready) || b.held - a.held);
      const [reuse, ...spare] = idle;
      // Idle workers keep their memory, so they are ended until the job fits.
      const held = spare.reduce((sum, slot) => sum + slot.held, 0);
      if (bytes + held + Math.max(reuse?.held ?? 0, job.peak) > this.#memoryBudget) {
        let victim: Slot | undefined;
        for (const slot of spare) if (slot.held > (victim?.held ?? 0)) victim = slot;
        // A job over the whole budget starts with nothing left over from others.
        if (!victim && reuse && reuse.held > (job.peak > this.#memoryBudget ? 0 : job.peak)) victim = reuse;
        if (victim) {
          this.#retire(victim);
          continue;
        }
      }

      // Workers have stopped starting: make do with those there are, for as long as there are any.
      if (!reuse && this.#failedStarts >= FAILED_STARTS) {
        if (this.#slots.size) return;
        this.#failedStarts = 0;
      }

      this.#queue.shift();
      const slot = reuse ?? this.#start();
      if (!slot) {
        this.#queue.unshift(job);
        this.#startFailed();
        continue;
      }
      slot.job = job;
      if (slot.ready) this.#send(slot);
    }
  }

  #start(): Slot | null {
    let slot: Slot | undefined;
    try {
      const worker = this.#makeWorker();
      const made: Slot = { worker, ready: false, job: null, run: null, held: 0, timer: undefined };
      slot = made;
      this.#slots.add(made);
      worker.onmessage = (e) => this.#receive(made, e.data);
      worker.onerror = () => this.#fail(made, 'crashed');
      this.#watch(made, 'crashed', START_LIMIT_MS);
      worker.postMessage({ t: 'init', module: this.#module });
      return made;
    } catch {
      if (slot) this.#retire(slot);
      return null;
    }
  }

  /** A failed start costs no picture, until several in a row have left no worker at all. */
  #startFailed(): void {
    // One still starting may yet be fine, so it is left to finish or fail.
    if (++this.#failedStarts < FAILED_STARTS || this.#slots.size) return;
    this.#failedStarts = 0;
    // Marked here and failed one by one by the pump, so that onFail may change the queue.
    for (const job of this.#queue) job.doomed = true;
  }

  #send(slot: Slot): void {
    const { file, settings, peak, limitMs } = slot.job!;
    const run = ++this.#runs;
    slot.run = run;
    slot.held = Math.max(slot.held, peak);
    this.#watch(slot, 'timed-out', limitMs);
    try {
      slot.worker.postMessage({ t: 'job', id: run, file, settings, limits: this.#limits });
    } catch {
      this.#fail(slot, 'crashed');
    }
  }

  /** Fails the slot with `code` after `limit`. A very late timer earns one fresh limit. */
  #watch(slot: Slot, code: FailCode, limit: number, fresh = true, ms = limit, deadline = this.#now() + limit): void {
    slot.timer = setTimeout(() => {
      const left = deadline - this.#now();
      if (left > 0) this.#watch(slot, code, limit, fresh, left, deadline);
      else if (fresh && -left > LATE_MS) this.#watch(slot, code, limit, false);
      else this.#fail(slot, code);
    }, ms);
  }

  #receive(slot: Slot, message: FromWorker): void {
    if (!this.#slots.has(slot)) return;
    if (message.t === 'ready') {
      if (slot.ready) return;
      slot.ready = true;
      this.#failedStarts = 0;
      clearTimeout(slot.timer);
      if (slot.job) this.#send(slot);
      return;
    }
    const job = slot.job;
    if (!job || message.id !== slot.run) return;
    if (message.t === 'stage') {
      this.#emit(() => this.#events.onStage(job.id, message.stage));
      return;
    }
    if (message.t === 'done') {
      this.#free(slot, this.#isBig(job));
      this.#emit(() => this.#events.onDone(job.id, message.result));
      this.#pump();
    } else {
      const broken = message.code === 'crashed' || message.code === 'out-of-memory';
      this.#fail(slot, message.code, message.detail, broken || this.#isBig(job));
    }
  }

  /** Ends the run on this worker with a failure, if it has a job, and moves on. */
  #fail(slot: Slot, code: FailCode, detail?: FailDetail, retire = true): void {
    if (!this.#slots.has(slot)) return;
    const job = slot.job;
    this.#free(slot, retire);
    if (!slot.ready) {
      // It never got the job, so the job goes back to the front of the line.
      if (job) this.#queue.unshift(job);
      this.#startFailed();
    } else if (job) this.#emit(() => this.#events.onFail(job.id, code, detail));
    this.#pump();
  }

  #isBig(job: Job): boolean {
    return job.peak > Math.min(RECYCLE_ABOVE, this.#memoryBudget);
  }

  #free(slot: Slot, retire: boolean): void {
    if (retire) return this.#retire(slot);
    clearTimeout(slot.timer);
    slot.job = null;
    slot.run = null;
  }

  #retire(slot: Slot): void {
    this.#slots.delete(slot);
    clearTimeout(slot.timer);
    slot.worker.onmessage = null;
    slot.worker.onerror = null;
    slot.worker.terminate();
  }

  // A bug in a callback is reported as usual, without leaving the queue stuck.
  #emit(event: () => void): void {
    try {
      event();
    } catch (error) {
      queueMicrotask(() => { throw error; });
    }
  }
}
