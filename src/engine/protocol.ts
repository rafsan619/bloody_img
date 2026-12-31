// What the page and a worker say to each other. `id` here numbers one run of a job,
// not the picture: the pool picks it and translates back for its events.
import type { FailCode, FailDetail, Limits, Result, Settings, Stage } from './types.ts';

export type ToWorker =
  | { t: 'init'; module: WebAssembly.Module }
  | { t: 'job'; id: number; file: Blob; settings: Settings; limits: Limits };

export type FromWorker =
  | { t: 'ready' }
  | { t: 'stage'; id: number; stage: Stage }
  | { t: 'done'; id: number; result: Result }
  | { t: 'fail'; id: number; code: FailCode; detail?: FailDetail };

export interface WorkerLike {
  postMessage(m: ToWorker, transfer?: Transferable[]): void;
  terminate(): void;
  // Typed as the browser types them, so that a real Worker fits.
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
}
