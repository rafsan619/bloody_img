import type { Kind } from '../engine/types.ts';

export type CodecErrorCode = 'unsupported' | 'damaged' | 'too-big' | 'out-of-memory' | 'internal';

export class CodecError extends Error {
  code: CodecErrorCode;
  /** The picture's size, when it is known and the code is `too-big`. */
  width?: number;
  height?: number;
  constructor(code: CodecErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.name = 'CodecError';
    this.code = code;
  }
}

export type EncodeInfo = {
  method: 'lossless' | 'exact-palette' | 'reduced-palette' | 'jpeg';
  looksLikePhoto: boolean;
  colours: number;
  /** Fully clear pixels in the opened file hid more than one colour. They are not in the new file. */
  hidColours: boolean;
  /** Some pixels are not solid. A JPEG would show them on white. */
  seeThrough: boolean;
};

type Exports = {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;
  blood_alloc(size: number, align: number): number;
  blood_free(ptr: number, size: number): void;
  __blood_last_trap_ptr(): number;
  sq_inspect(ptr: number, len: number, out: number, outLen: number): number;
  sq_decode(ptr: number, len: number, maxPixels: number, status: number, statusLen: number): bigint;
  sq_size(pic: bigint, out: number, outLen: number): number;
  sq_resize(pic: bigint, w: number, h: number): number;
  sq_turn(pic: bigint, orientation: number): number;
  sq_encode(pic: bigint, format: number, quality: number, info: number, infoLen: number): bigint;
  sq_out_len(out: bigint): number;
  sq_out_read(out: bigint, dst: number, dstLen: number): number;
  sq_free_pic(pic: bigint): number;
  sq_free_out(out: bigint): number;
};

const FORMAT: Record<Kind, number> = { png: 1, jpeg: 2, webp: 4 };
const KIND: Record<number, Kind | undefined> = { 1: 'png', 2: 'jpeg', 4: 'webp' };
const METHOD = ['lossless', 'exact-palette', 'reduced-palette', 'jpeg'] as const;
const STATUS: Record<number, CodecErrorCode | undefined> = { 1: 'unsupported', 2: 'damaged', 3: 'too-big', 4: 'internal', 5: 'unsupported', 6: 'out-of-memory' };
/** Blood's own limit for one picture. */
const MAX_PIXELS = 67_108_864;
/** The number Blood records when it stops because memory ran out. */
const TRAP_OUT_OF_MEMORY = 7;

const errorFor = (status: number) => new CodecError(STATUS[status] ?? 'internal');

/** One copy of the Blood module. After a crash it is dead and must be replaced. */
export class Codec {
  #x: Exports;
  #dead = false;

  private constructor(x: Exports) {
    this.#x = x;
  }

  static async create(module: WebAssembly.Module): Promise<Codec> {
    const { exports } = await WebAssembly.instantiate(module, {});
    const x = exports as unknown as Exports;
    x.__wasm_call_ctors?.();
    return new Codec(x);
  }

  get dead(): boolean {
    return this.#dead;
  }

  get memoryBytes(): number {
    return this.#x.memory.buffer.byteLength;
  }

  inspect(bytes: Uint8Array): { width: number; height: number; kind: Kind; hasAlpha: boolean } {
    return this.#withBytes(bytes, (ptr) =>
      this.#withBuffer(16, (out) => {
        const status = this.#call((x) => x.sq_inspect(ptr, bytes.length, out, 16));
        const v = this.#view(out, 16);
        if (status !== 0) {
          const error = errorFor(status);
          if (error.code === 'too-big') [error.width, error.height] = [v.getUint32(0, true), v.getUint32(4, true)];
          throw error;
        }
        const kind = KIND[v.getUint8(8)];
        if (!kind) throw new CodecError('unsupported');
        return { width: v.getUint32(0, true), height: v.getUint32(4, true), kind, hasAlpha: v.getUint8(10) === 1 };
      }));
  }

  open(bytes: Uint8Array, maxPixels: number): Picture {
    if (!(maxPixels >= 1)) throw new RangeError(`maxPixels must be at least 1, not ${maxPixels}`);
    const cap = Math.min(Math.floor(maxPixels), MAX_PIXELS);
    const handle = this.#withBytes(bytes, (ptr) =>
      this.#withBuffer(4, (status) => {
        const pic = this.#call((x) => x.sq_decode(ptr, bytes.length, cap, status, 4));
        if (pic === 0n) throw errorFor(this.#view(status, 4).getInt32(0, true));
        return pic;
      }));
    return new Picture(this, handle);
  }

  /** @internal */
  size(pic: bigint): [number, number] {
    return this.#withBuffer(8, (out) => {
      const status = this.#call((x) => x.sq_size(pic, out, 8));
      if (status !== 0) throw errorFor(status);
      const v = this.#view(out, 8);
      return [v.getUint32(0, true), v.getUint32(4, true)];
    });
  }

  /** @internal */
  resize(pic: bigint, w: number, h: number): void {
    const status = this.#call((x) => x.sq_resize(pic, w, h));
    if (status !== 0) throw errorFor(status);
  }

  /** @internal */
  turn(pic: bigint, orientation: number): void {
    const status = this.#call((x) => x.sq_turn(pic, orientation));
    if (status !== 0) throw errorFor(status);
  }

  /** @internal */
  encode(pic: bigint, kind: Kind, quality: number): { bytes: Uint8Array; info: EncodeInfo } {
    return this.#withBuffer(8, (infoPtr) => {
      const out = this.#call((x) => x.sq_encode(pic, FORMAT[kind], quality, infoPtr, 8));
      const v = this.#view(infoPtr, 8);
      if (out === 0n) throw errorFor(v.getInt32(0, true));
      const info: EncodeInfo = {
        method: METHOD[v.getUint8(4)] ?? 'lossless',
        looksLikePhoto: v.getUint8(5) === 1,
        colours: v.getUint8(6) + 1,
        hidColours: (v.getUint8(7) & 1) !== 0,
        seeThrough: (v.getUint8(7) & 2) !== 0,
      };
      try {
        const len = this.#call((x) => x.sq_out_len(out)) >>> 0;
        return this.#withBuffer(len, (dst) => {
          const status = this.#call((x) => x.sq_out_read(out, dst, len));
          if (status !== 0) throw errorFor(status);
          return { bytes: new Uint8Array(this.#x.memory.buffer, dst, len).slice(), info };
        });
      } finally {
        if (!this.#dead) this.#call((x) => x.sq_free_out(out));
      }
    });
  }

  /** @internal */
  release(pic: bigint): void {
    if (!this.#dead) this.#call((x) => x.sq_free_pic(pic));
  }

  /** Any crash inside the module ends this copy of it. */
  #call<T>(run: (x: Exports) => T): T {
    if (this.#dead) throw new CodecError('internal');
    try {
      return run(this.#x);
    } catch (cause) {
      this.#dead = true;
      throw new CodecError(this.#ranOut() ? 'out-of-memory' : 'internal', { cause });
    }
  }

  /** After a crash: was it for lack of memory? */
  #ranOut(): boolean {
    try {
      const at = this.#x.__blood_last_trap_ptr() >>> 0;
      return at !== 0 && this.#view(at, 4).getUint32(0, true) === TRAP_OUT_OF_MEMORY;
    } catch {
      return false;
    }
  }

  // Memory may move on any call, so views are made fresh each time.
  #view(ptr: number, len: number): DataView {
    return new DataView(this.#x.memory.buffer, ptr, len);
  }

  #withBuffer<T>(size: number, use: (ptr: number) => T): T {
    const room = Math.max(size, 1);
    const ptr = this.#call((x) => x.blood_alloc(room, 16)) >>> 0;
    if (ptr === 0) throw new CodecError('out-of-memory');
    try {
      return use(ptr);
    } finally {
      if (!this.#dead) this.#call((x) => x.blood_free(ptr, room));
    }
  }

  #withBytes<T>(bytes: Uint8Array, use: (ptr: number) => T): T {
    return this.#withBuffer(bytes.length, (ptr) => {
      new Uint8Array(this.#x.memory.buffer, ptr, bytes.length).set(bytes);
      return use(ptr);
    });
  }
}

export class Picture {
  #codec: Codec;
  #handle: bigint;
  #width: number;
  #height: number;

  /** Made by `Codec.open`. */
  constructor(codec: Codec, handle: bigint) {
    this.#codec = codec;
    this.#handle = handle;
    [this.#width, this.#height] = codec.size(handle);
  }

  get width(): number {
    return this.#width;
  }

  get height(): number {
    return this.#height;
  }

  resize(w: number, h: number): void {
    this.#codec.resize(this.#handle, w, h);
    [this.#width, this.#height] = this.#codec.size(this.#handle);
  }

  turn(orientation: number): void {
    this.#codec.turn(this.#handle, orientation);
    [this.#width, this.#height] = this.#codec.size(this.#handle);
  }

  encode(kind: Kind, quality: number): { bytes: Uint8Array; info: EncodeInfo } {
    return this.#codec.encode(this.#handle, kind, quality);
  }

  free(): void {
    this.#codec.release(this.#handle);
  }
}
