// A pretend engine for building and testing the screen. It is never part of the
// real site. Tests say what happens to each file, by name, through `plans`.
import type { FailCode, FailDetail, JobEvents, Kind, Limits, Note, Result, Settings, Stage } from '../engine/types.ts';
import type { Engine, Job } from './app.ts';

export type Plan = {
  after?: number;          // new size as a share of the old one (0.4 if left out)
  scale?: number;          // new width and height as a share of the old ones
  notes?: Note[];
  fail?: FailCode;
  detail?: FailDetail;
  hold?: Stage;            // stops at this stage until release(name)
};

const STAGES: Stage[] = ['reading', 'opening', 'resizing', 'saving'];
const AT_ONCE = 4;

export class FakeEngine implements Engine {
  readonly phone: boolean;
  readonly limits: Limits;
  readonly maxFiles: number;
  readonly ready = Promise.resolve();
  events: JobEvents | null = null;

  readonly plans: Record<string, Plan> = {};
  // What the screen asked for, in order. A rerun is listed once for each of its settings.
  readonly added: { name: string; settings: Settings }[] = [];
  readonly reruns: { names: string[]; settings: Settings }[] = [];
  readonly cancelled: string[] = [];

  #runs = new Map<number, { file: File; settings: Settings; started: boolean }>();
  #held = new Map<string, () => void>();

  constructor({ phone = false, maxFiles = phone ? 50 : 500 }: { phone?: boolean; maxFiles?: number } = {}) {
    this.phone = phone;
    this.maxFiles = maxFiles;
    this.limits = phone ? { maxPixels: 24_000_000, maxBytes: 40_000_000 } : { maxPixels: 48_000_000, maxBytes: 150_000_000 };
  }

  add(id: number, file: File, settings: Settings): void {
    this.added.push({ name: file.name, settings });
    this.#runs.set(id, { file, settings, started: false });
    this.#next();
  }

  cancel(id: number): void {
    const run = this.#runs.get(id);
    if (run) this.cancelled.push(run.file.name);
    this.#runs.delete(id);
    this.#next();
  }

  rerunAll(jobs: Job[]): void {
    for (const same of Map.groupBy(jobs, (j) => JSON.stringify(j.settings)).values()) {
      this.reruns.push({ names: same.map((j) => j.file.name), settings: same[0]!.settings });
    }
    this.#runs = new Map(jobs.map(({ id, file, settings }) => [id, { file, settings, started: false }]));
    this.#next();
  }

  rest(): void {}

  /** Lets a file go on from the stage its plan holds it at. */
  release(name: string): void {
    delete this.plans[name]?.hold;
    this.#held.get(name)?.();
    this.#held.delete(name);
  }

  #next(): void {
    const busy = [...this.#runs.values()].filter((r) => r.started).length;
    const waiting = [...this.#runs].filter(([, r]) => !r.started).slice(0, Math.max(0, AT_ONCE - busy));
    for (const [id] of waiting) void this.#run(id);
  }

  async #run(id: number): Promise<void> {
    const run = this.#runs.get(id)!;
    run.started = true;
    const { file, settings } = run;
    const plan = this.plans[file.name] ?? {};
    // A run that was cancelled or replaced says nothing more.
    const current = () => this.#runs.get(id) === run;

    for (const stage of STAGES) {
      if (stage === 'resizing' && !settings.maxEdge && plan.hold !== stage) continue;
      await new Promise((r) => setTimeout(r, 5));
      if (!current()) return;
      this.events?.onStage(id, stage);
      if (plan.fail && stage === 'opening') break;
      if (plan.hold === stage) await new Promise<void>((r) => this.#held.set(file.name, r));
      if (!current()) return;
    }
    const result = plan.fail ? null : await pretend(file, settings, plan);
    if (!current()) return;
    this.#runs.delete(id);
    if (result) this.events?.onDone(id, result);
    else this.events?.onFail(id, plan.fail!, plan.detail);
    this.#next();
  }
}

/** A real picture when the file is one, filled up with zeros to the wanted size. */
async function pretend(file: File, settings: Settings, { after = 0.4, scale = 1, notes: planned = [] }: Plan): Promise<Result> {
  const size = Math.max(1, Math.round(file.size * after));
  const kind: Kind = settings.format === 'same' ? (file.type === 'image/png' ? 'png' : 'jpeg') : settings.format;
  const notes = planned.filter((n) => kind === 'png' || !n.startsWith('looks-like'));
  const bytes = new Uint8Array(size);
  let width = 1;
  let height = 1;
  const picture = await createImageBitmap(file).catch(() => null);
  if (picture) {
    // Smaller until it fits, because a browser's PNGs are large.
    for (let s = scale; ; s *= 0.7) {
      width = Math.max(1, Math.round(picture.width * s));
      height = Math.max(1, Math.round(picture.height * s));
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext('2d')!.drawImage(picture, 0, 0, width, height);
      const blob = await canvas.convertToBlob({ type: `image/${kind}`, quality: 0.3 });
      if (blob.size <= size) { bytes.set(new Uint8Array(await blob.arrayBuffer())); break; }
      if (width === 1 && height === 1) return { bytes: new Uint8Array(await blob.arrayBuffer()), kind, width, height, notes };
    }
    picture.close();
  }
  return { bytes, kind, width, height, notes };
}
