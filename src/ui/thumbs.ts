// Small pictures for the rows. Made only for rows near the screen, one at a
// time, so 500 large photos never sit in memory together.
import type { Limits } from '../engine/types.ts';

const EDGE = 168;   // the longer side of the opening in a slide mount, on a sharp screen

export class Thumbs {
  #limits: Limits;
  #files = new Map<Element, { file: File; img: HTMLImageElement }>();
  #urls = new Map<Element, string>();
  #queue: Element[] = [];
  #busy = false;
  #watcher = new IntersectionObserver((seen) => {
    for (const { isIntersecting, target } of seen) {
      if (isIntersecting) this.#queue.push(target);
      else this.#queue = this.#queue.filter((e) => e !== target);
    }
    void this.#work();
  }, { rootMargin: '400px' });

  constructor(limits: Limits) { this.#limits = limits; }

  watch(mount: Element, file: File, img: HTMLImageElement): void {
    if (file.size > this.#limits.maxBytes) return;
    this.#files.set(mount, { file, img });
    this.#watcher.observe(mount);
  }

  /** Forgets every row and gives the memory back. */
  clear(): void {
    this.#watcher.disconnect();
    this.#queue = [];
    this.#files.clear();
    for (const url of this.#urls.values()) URL.revokeObjectURL(url);
    this.#urls.clear();
  }

  async #work(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    for (let mount = this.#queue.shift(); mount; mount = this.#queue.shift()) {
      const job = this.#files.get(mount);
      if (!job) continue;
      this.#watcher.unobserve(mount);
      // Not every file is a picture this browser can open: those stay empty.
      const small = await shrink(job.file, this.#limits.maxPixels).catch(() => null);
      // The row may have gone while this was being made.
      if (!small || this.#files.get(mount) !== job) continue;
      const url = URL.createObjectURL(small);
      this.#urls.set(mount, url);
      job.img.src = url;
      job.img.hidden = false;
    }
    this.#busy = false;
  }
}

async function shrink(file: File, maxPixels: number): Promise<Blob | null> {
  const { width, height } = await measure(file);
  if (!width || !height || width * height > maxPixels) return null;
  const share = Math.min(1, EDGE / Math.max(width, height));
  const resizeWidth = Math.max(1, Math.round(width * share));
  const resizeHeight = Math.max(1, Math.round(height * share));
  const picture = await createImageBitmap(file, { resizeWidth, resizeHeight, resizeQuality: 'medium' });
  const canvas = el2d(resizeWidth, resizeHeight);
  canvas.getContext('2d')!.drawImage(picture, 0, 0, resizeWidth, resizeHeight);
  picture.close();
  return new Promise((done) => canvas.toBlob(done));
}

function el2d(width: number, height: number): HTMLCanvasElement {
  return Object.assign(document.createElement('canvas'), { width, height });
}

/** Width and height, without unpacking the pixels. */
async function measure(file: File): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
    return { width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}
