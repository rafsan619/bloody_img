// Runs inside each Web Worker: messages in, one picture at a time through `runJob`, messages out.
import { Codec } from '../core/codec.ts';
import { asJobError, JobError, runJob } from './job.ts';
import type { FromWorker, ToWorker } from './protocol.ts';

type Job = Extract<ToWorker, { t: 'job' }>;

let codec: Codec | undefined;

const say = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, { transfer });

async function start(module: WebAssembly.Module): Promise<void> {
  try {
    codec = await Codec.create(module);
    say({ t: 'ready' });
  } catch (error) {
    // Only an error outside any promise reaches the page's `onerror`.
    setTimeout(() => { throw error; });
  }
}

/** Fails when the file was moved, deleted or changed since it was added. */
async function read(file: Blob): Promise<ArrayBuffer> {
  try {
    return await file.arrayBuffer();
  } catch (error) {
    if (error instanceof RangeError) throw error;   // no room for it
    throw new JobError('unreadable', undefined, { cause: error });
  }
}

/** Always ends in exactly one `done` or `fail`. */
async function work({ id, file, settings, limits }: Job): Promise<void> {
  try {
    if (!codec) throw new JobError('crashed');
    say({ t: 'stage', id, stage: 'reading' });
    // Checked here too, so that an enormous file is never read into memory.
    if (file.size > limits.maxBytes) throw new JobError('too-many-bytes');
    const bytes = new Uint8Array(await read(file));
    const result = await runJob(codec, bytes, settings, limits, (stage) => say({ t: 'stage', id, stage }));
    say({ t: 'done', id, result }, [result.bytes.buffer as ArrayBuffer]);
  } catch (error) {
    const { code, detail } = asJobError(error);
    say({ t: 'fail', id, code, detail });
  }
}

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if (data.t === 'init') void start(data.module);
  else void work(data);
};
