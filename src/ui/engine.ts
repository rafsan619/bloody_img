// Joins the screen to the workers: looks at each file's size, then queues it.
import { Pool } from '../engine/pool.ts';
import type { WorkerLike } from '../engine/protocol.ts';
import type { JobEvents, Kind, Limits, Settings } from '../engine/types.ts';
import { readSize } from '../files/meta.ts';
import { sniff } from '../files/sniff.ts';
import type { Engine } from './app.ts';

const PHONE = { maxFiles: 50, memoryBudget: 300e6, limits: { maxPixels: 24_000_000, maxBytes: 40_000_000 } };
const COMPUTER = { maxFiles: 500, memoryBudget: 1e9, limits: { maxPixels: 48_000_000, maxBytes: 150_000_000 } };
/** Far enough into a file to find its size in all but odd cases. */
const HEAD_BYTES = 256 * 1024;

type Estimate = { pixels: number; kind: Kind };
type Waiting = { id: number; file: File; settings: Settings };

/** What the picture will need. Anything that isn't one is turned away at once, so it needs nothing. */
async function look(file: File): Promise<Estimate> {
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  const kind = sniff(head);
  if (kind === 'heic' || kind === 'avif' || kind === 'unknown') return { pixels: 1, kind: 'jpeg' };
  const size = readSize(head, kind);
  // NaN makes the pool plan for the largest picture allowed.
  return { pixels: size ? size.width * size.height : NaN, kind };
}

class PoolEngine implements Engine {
  readonly phone: boolean;
  readonly limits: Limits;
  readonly maxFiles: number;
  readonly ready: Promise<void>;
  events: JobEvents | null = null;

  #pool: Pool | null = null;
  #waiting: Waiting[] = [];     // in order, until their size is known
  #looking = false;
  #known = new WeakMap<File, Estimate>();

  constructor(module: Promise<WebAssembly.Module>, makeWorker: () => WorkerLike, phone: boolean, threads: number) {
    const { limits, maxFiles, memoryBudget } = phone ? PHONE : COMPUTER;
    this.phone = phone;
    this.limits = limits;
    this.maxFiles = maxFiles;
    const size = phone ? 1 : Math.min(4, Math.max(1, threads - 1));
    this.ready = module.then((module) => {
      this.#pool = new Pool({
        makeWorker, module, size, memoryBudget, limits,
        events: {
          onStage: (id, stage) => this.events?.onStage(id, stage),
          onDone: (id, result) => this.events?.onDone(id, result),
          onFail: (id, code, detail) => this.events?.onFail(id, code, detail),
        },
      });
      void this.#next();
    });
  }

  add(id: number, file: File, settings: Settings): void {
    this.cancel(id);
    this.#waiting.push({ id, file, settings });
    void this.#next();
  }

  cancel(id: number): void {
    this.#waiting = this.#waiting.filter((w) => w.id !== id);
    this.#pool?.cancel(id);
  }

  rerunAll(jobs: { id: number; file: File }[], settings: Settings): void {
    this.#waiting = jobs.map(({ id, file }) => ({ id, file, settings }));
    this.#pool?.replaceAll([]);   // ends every run with the old settings now
    void this.#next();
  }

  rest(): void {
    this.#pool?.rest();
  }

  /** One at a time, so that pictures run in the order they came. */
  async #next(): Promise<void> {
    if (this.#looking || !this.#pool) return;
    this.#looking = true;
    for (let first = this.#waiting[0]; first; first = this.#waiting[0]) {
      let estimate = this.#known.get(first.file);
      if (!estimate) {
        // An unreadable file still goes to a worker, which says what is wrong.
        estimate = await look(first.file).catch(() => ({ pixels: 1, kind: 'jpeg' as const }));
        this.#known.set(first.file, estimate);
      } else await null;
      if (this.#waiting[0] !== first) continue;   // cancelled or replaced meanwhile
      this.#waiting.shift();
      this.#pool.add(first.id, first.file, first.settings, estimate);
    }
    this.#looking = false;
  }
}

/** `ready` settles once pictures can run. Those added before that wait. */
export function createEngine(
  module: Promise<WebAssembly.Module>,
  makeWorker: () => WorkerLike,
  phone: boolean,
  threads: number = navigator.hardwareConcurrency,
): Engine {
  return new PoolEngine(module, makeWorker, phone, threads);
}
