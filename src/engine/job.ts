// One picture from start to finish: its bytes and the settings in, the smaller file out.
import { CodecError, type Codec } from '../core/codec.ts';
import { addMeta, DamagedError, readMeta, stripPrivate, type Meta } from '../files/meta.ts';
import { sniff } from '../files/sniff.ts';
import type { FailCode, FailDetail, Kind, Limits, Note, Result, Settings, Stage } from './types.ts';

/** A result has to be at least 2% smaller to be worth replacing the original. */
const WORTH_IT = 0.98;
/**
 * Bytes per pixel from which a PNG must be a photo. One with too many colours for
 * a palette may also be a smooth drawing, which is tiny. One that was reduced to
 * 256 colours may be a page with photos on it: those stay below 0.27 and photos
 * above 0.45 at the usual quality.
 */
const PHOTO_WHOLE = 1;
const PHOTO_REDUCED = 0.35;
/** From here on a JPEG can be as large as a PNG of 256 colours. */
const FINE_JPEG = 90;
const LONGEST_SIDE: Record<Kind, number> = { png: Infinity, webp: 16_383, jpeg: 65_535 };

export class JobError extends Error {
  code: FailCode;
  detail?: FailDetail;
  constructor(code: FailCode, detail?: FailDetail, options?: ErrorOptions) {
    super(code, options);
    this.name = 'JobError';
    this.code = code;
    this.detail = detail;
  }
}

/**
 * Compresses one picture. The size in the result is the stored one: a file that
 * keeps its orientation tag may be shown the other way round.
 * Any failure is a `JobError`.
 */
export async function runJob(codec: Codec, bytes: Uint8Array, s: Settings, l: Limits, onStage: (s: Stage) => void): Promise<Result> {
  try {
    return await compress(codec, bytes, s, l, onStage);
  } catch (error) {
    throw asJobError(error);
  }
}

async function compress(codec: Codec, bytes: Uint8Array, s: Settings, l: Limits, onStage: (s: Stage) => void): Promise<Result> {
  if (bytes.length > l.maxBytes) throw new JobError('too-many-bytes');
  const from = sniff(bytes);
  if (from === 'unknown') throw new JobError('unsupported');
  if (from === 'heic' || from === 'avif') throw new JobError(from);
  const { width, height } = codec.inspect(bytes);
  if (width * height > l.maxPixels) throw tooManyPixels(width, height);

  const meta = await readMeta(bytes, from);
  if (meta.animated) {
    const kept = strip(bytes, from);
    if (!kept) throw new JobError('damaged');
    return { bytes: kept, kind: from, width, height, notes: ['animated-kept'] };
  }

  const kind = s.format === 'same' ? from : s.format;
  const upright = from === 'jpeg' || kind !== from;
  const size = fit(width, height, s.maxEdge);
  const made = redraw(codec, bytes, { kind, size, turn: upright ? meta.orientation : 1 }, s.quality, l, onStage);
  const file = await addMeta(made.bytes, kind, {
    icc: meta.icc,
    pngColour: from === 'png' ? meta.pngColour : null,
    orientation: upright ? 1 : meta.orientation,
  });

  // Advice to use JPEG is only true of a PNG that is still big.
  const photo = (b: Uint8Array): Note[] => {
    const from = made.looksLikePhoto ? PHOTO_WHOLE : made.method === 'reduced-palette' && s.quality < FINE_JPEG ? PHOTO_REDUCED : Infinity;
    if (kind !== 'png' || b.length < made.width * made.height * from) return [];
    return [made.seeThrough ? 'looks-like-clear-photo' : 'looks-like-photo'];
  };
  // An original whose clear pixels still hold colours could give back what the person erased.
  // Not covered: a lossy WebP, where such colours are always left over, and moving pictures.
  const erased = made.hidColours && meta.lossless;
  if (kind === from && !size && !erased) {
    const original = strip(bytes, from);
    if (original && file.length > original.length * WORTH_IT) {
      return { bytes: original, kind, width, height, notes: ['kept', ...photo(original)] };
    }
  }
  const notes = photo(file);
  if (file.length > bytes.length) notes.push('bigger-than-original');
  return { bytes: file, kind, width: made.width, height: made.height, notes };
}

type Plan = { kind: Kind; size: [number, number] | null; turn: Meta['orientation'] };

/** Everything that needs the open picture. It is closed again however this ends. */
function redraw(codec: Codec, bytes: Uint8Array, { kind, size, turn }: Plan, quality: number, l: Limits, onStage: (s: Stage) => void) {
  onStage('opening');
  const picture = codec.open(bytes, l.maxPixels);
  try {
    if (size) {
      onStage('resizing');
      picture.resize(...size);
    }
    if (turn !== 1) picture.turn(turn);
    const { width, height } = picture;
    if (Math.max(width, height) > LONGEST_SIDE[kind]) throw new JobError(kind === 'webp' ? 'webp-too-long' : 'jpeg-too-long');
    onStage('saving');
    const { bytes: file, info } = picture.encode(kind, quality);
    return { bytes: file, width, height, ...info };
  } finally {
    picture.free();
  }
}

/** The new size when the longer side is over the limit, or null to leave it alone. */
function fit(width: number, height: number, maxEdge: number | null): [number, number] | null {
  const longer = Math.max(width, height);
  if (maxEdge === null || longer <= maxEdge) return null;
  const side = (n: number) => Math.max(1, Math.round((n * maxEdge) / longer));
  return [side(width), side(height)];
}

/** The original without private details, or null if it is too damaged to clean safely. */
function strip(bytes: Uint8Array, kind: Kind): Uint8Array | null {
  try {
    return stripPrivate(bytes, kind);
  } catch (error) {
    if (error instanceof DamagedError) return null;
    throw error;
  }
}

const tooManyPixels = (width: number, height: number, cause?: unknown) =>
  new JobError('too-many-pixels', { megapixels: (width * height) / 1e6 }, { cause });

/** Turns anything that was thrown into what the page can be told. */
export function asJobError(error: unknown): JobError {
  if (error instanceof JobError) return error;
  // How JavaScript says that it has no room for a new array.
  if (error instanceof RangeError) return new JobError('out-of-memory', undefined, { cause: error });
  if (!(error instanceof CodecError)) return new JobError('crashed', undefined, { cause: error });
  const { code, width, height } = error;
  if (code === 'too-big') return width && height ? tooManyPixels(width, height, error) : new JobError('too-many-pixels', undefined, { cause: error });
  return new JobError(code === 'internal' ? 'crashed' : code, undefined, { cause: error });
}
