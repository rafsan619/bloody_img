/**
 * Picture metadata: reading it, carrying it over and removing private details.
 *
 * Removal works from lists of what to keep, so anything unknown is dropped.
 * Files may be damaged or hostile: every length is checked against the bytes
 * that are left, and the only error thrown is RangeError.
 */
import type { Kind } from '../engine/types.ts';
import { ascii, crc32, join, startsWith, u16be, u16le, u24le, u32be, u32le } from './bytes.ts';

export type Meta = { orientation: number; icc: Uint8Array | null; pngColour: Uint8Array | null; animated: boolean };
type NewMeta = { icc: Uint8Array | null; pngColour?: Uint8Array | null; orientation?: number };
type Size = { width: number; height: number };

const HEAD_BYTES = 256 * 1024;
const MAX_PROFILE_BYTES = 16 * 1024 * 1024;
const damaged = () => new RangeError('damaged picture');

/** Items up to the first damaged one, for readers that can work with part of a file. */
function readable<T>(items: Iterable<T>): T[] {
  const out: T[] = [];
  try {
    for (const item of items) out.push(item);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
  }
  return out;
}

// EXIF. Only the orientation is ever read, and only it is ever written.

function orientationOf(exif: Uint8Array): number {
  const t = startsWith(exif, 'Exif\0\0') ? exif.subarray(6) : exif;
  const little = startsWith(t, 'II');
  if (t.length < 8 || (!little && !startsWith(t, 'MM'))) return 1;
  const u16 = (at: number) => (little ? u16le(t, at) : u16be(t, at));
  const u32 = (at: number) => (little ? u32le(t, at) : u32be(t, at));
  const directory = u32(4);
  if (u16(2) !== 42 || directory + 2 > t.length) return 1;
  const count = u16(directory);
  for (let i = 0, at = directory + 2; i < count && at + 12 <= t.length; i++, at += 12) {
    if (u16(at) !== 0x0112) continue;
    const type = u16(at + 2);
    if ((type !== 3 && type !== 4) || u32(at + 4) !== 1) return 1;
    const value = type === 3 ? u16(at + 8) : u32(at + 8);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}

/** A big-endian TIFF block holding the orientation and nothing else. */
const orientationTiff = (o: number) =>
  Uint8Array.of(0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0);

const turned = (o: number | undefined): o is number => o !== undefined && Number.isInteger(o) && o >= 2 && o <= 8;

// JPEG

/** A marker with its data. A scan's item also holds the compressed data that follows it. */
type Segment = { marker: number; start: number; end: number; data: Uint8Array };

function* jpegSegments(b: Uint8Array): Generator<Segment> {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw damaged();
  let at = 2;
  for (;;) {
    at = b.indexOf(0xff, at); // Anything that is not a marker is skipped.
    if (at < 0 || at + 1 >= b.length) return;
    const marker = b[at + 1]!;
    if (marker === 0xff) {
      at += 1;
    } else if (marker === 0x00) {
      at += 2;
    } else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      yield { marker, start: at, end: at + 2, data: b.subarray(at + 2, at + 2) };
      if (marker === 0xd9) return;
      at += 2;
    } else {
      if (at + 4 > b.length) throw damaged();
      const length = u16be(b, at + 2);
      if (length < 2 || length > b.length - at - 2) throw damaged();
      let end = at + 2 + length;
      if (marker === 0xda) end = scanEnd(b, end);
      yield { marker, start: at, end, data: b.subarray(at + 4, at + 2 + length) };
      at = end;
    }
  }
}

/** Where compressed data stops: the next marker that is not a stuffed byte or a restart. */
function scanEnd(b: Uint8Array, from: number): number {
  for (let at = b.indexOf(0xff, from); at >= 0 && at + 1 < b.length; at = b.indexOf(0xff, at + 1)) {
    const next = b[at + 1]!;
    if (next !== 0x00 && next !== 0xff && (next < 0xd0 || next > 0xd7)) return at;
  }
  return b.length;
}

function segment(marker: number, ...data: Uint8Array[]): Uint8Array {
  const body = join(data);
  const length = body.length + 2;
  return join([Uint8Array.of(0xff, marker, length >> 8, length & 255), body]);
}

const isExif = (s: Segment) => s.marker === 0xe1 && startsWith(s.data, 'Exif\0\0');
const isProfile = (s: Segment) => s.marker === 0xe2 && s.data.length >= 14 && startsWith(s.data, 'ICC_PROFILE\0');
const exifSegment = (o: number) => segment(0xe1, ascii('Exif\0\0'), orientationTiff(o));

function stripJpeg(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let orientation = 1;
  let exifAt = 1;
  for (const s of jpegSegments(b)) {
    const m = s.marker;
    if (isExif(s) && orientation === 1) orientation = orientationOf(s.data);
    if (m === 0xe0) {
      // The JFIF header, without its thumbnail. Other APP0 blocks hold thumbnails too.
      if (s.data.length >= 14 && startsWith(s.data, 'JFIF\0')) {
        parts.push(segment(m, s.data.subarray(0, 12), Uint8Array.of(0, 0)));
        if (parts.length === 2) exifAt = 2;
      }
    } else if (m === 0xee) {
      // Adobe's colour transform flag, which decoders need.
      if (s.data.length >= 12 && startsWith(s.data, 'Adobe')) parts.push(segment(m, s.data.subarray(0, 12)));
    } else if (isProfile(s) || (m >= 0xc0 && m <= 0xdf && m !== 0xc8 && m !== 0xd8)) {
      // Frames, tables, scans and the end marker. The other APPn blocks and comments are left out.
      parts.push(b.subarray(s.start, s.end));
    }
  }
  if (orientation !== 1) parts.splice(exifAt, 0, exifSegment(orientation));
  return join(parts);
}

function profileSegments(icc: Uint8Array): Uint8Array[] {
  const most = 65_519;
  const count = Math.ceil(icc.length / most);
  if (count > 255) throw new RangeError('colour profile too large for JPEG');
  return Array.from({ length: count }, (_, i) =>
    segment(0xe2, ascii('ICC_PROFILE\0'), Uint8Array.of(i + 1, count), icc.subarray(i * most, (i + 1) * most)),
  );
}

function addJpeg(b: Uint8Array, meta: NewMeta): Uint8Array {
  const icc = meta.icc?.length ? meta.icc : null;
  const orientation = turned(meta.orientation) ? meta.orientation : null;
  if (!icc && !orientation) return new Uint8Array(b);

  const segments = [...jpegSegments(b)];
  const first = segments[0];
  const insertAt = first?.marker === 0xe0 && first.start === 2 ? first.end : 2;
  const parts = [b.subarray(0, insertAt)];
  if (orientation) parts.push(exifSegment(orientation));
  if (icc) parts.push(...profileSegments(icc));
  let from = insertAt;
  for (const s of segments) {
    if ((orientation && isExif(s)) || (icc && isProfile(s))) {
      parts.push(b.subarray(from, s.start));
      from = s.end;
    }
  }
  parts.push(b.subarray(from));
  return join(parts);
}

function joinProfile(parts: Uint8Array[]): Uint8Array | null {
  const count = parts.length;
  const ordered: Uint8Array[] = [];
  for (const p of parts) {
    const n = p[12]!;
    if (p[13] !== count || n < 1 || n > count || ordered[n - 1]) return null;
    ordered[n - 1] = p.subarray(14);
  }
  return count ? join(ordered) : null;
}

// PNG

type Chunk = { type: string; data: Uint8Array; raw: Uint8Array };

const PNG_SIGNATURE = '\x89PNG\r\n\x1a\n';
/** Chunks that affect how the picture looks or moves. Everything else is left out. */
const PNG_KEEP = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'mDCV', 'cLLI',
  'bKGD', 'hIST', 'pHYs', 'sPLT', 'acTL', 'fcTL', 'fdAT',
]);
const PNG_COLOUR = new Set(['sRGB', 'gAMA', 'cHRM', 'cICP']);

function* chunksFrom(b: Uint8Array, at: number): Generator<Chunk> {
  while (at < b.length) {
    if (b.length - at < 12) throw damaged();
    const length = u32be(b, at);
    if (length > b.length - at - 12) throw damaged();
    const type = String.fromCharCode(...b.subarray(at + 4, at + 8));
    yield { type, data: b.subarray(at + 8, at + 8 + length), raw: b.subarray(at, at + 12 + length) };
    if (type === 'IEND') return;
    at += 12 + length;
  }
}

function pngChunks(b: Uint8Array): Generator<Chunk> {
  if (!startsWith(b, PNG_SIGNATURE)) throw damaged();
  return chunksFrom(b, 8);
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(ascii(type), 4);
  out.set(data, 8);
  view.setUint32(data.length + 8, crc32(out.subarray(4, data.length + 8)));
  return out;
}

/** Writes new chunks straight after IHDR, where colour chunks have to be. */
function rebuildPng(b: Uint8Array, chunks: Chunk[], extra: Uint8Array[], drop: (type: string) => boolean): Uint8Array {
  const parts = [b.subarray(0, 8)];
  for (const c of chunks) {
    if (!drop(c.type)) parts.push(c.raw);
    if (c.type === 'IHDR') parts.push(...extra.splice(0));
  }
  if (extra.length) throw damaged();
  return join(parts);
}

function stripPng(b: Uint8Array): Uint8Array {
  const chunks = [...pngChunks(b)];
  let orientation = 1;
  for (const c of chunks) if (c.type === 'eXIf' && orientation === 1) orientation = orientationOf(c.data);
  const extra = orientation === 1 ? [] : [pngChunk('eXIf', orientationTiff(orientation))];
  // IEND has no data, so anything in it is something else.
  const emptied = chunks.map((c) => (c.type === 'IEND' && c.data.length ? { ...c, raw: pngChunk('IEND', new Uint8Array()) } : c));
  return rebuildPng(b, emptied, extra, (type) => !PNG_KEEP.has(type));
}

async function compress(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Null for data that is damaged or unpacks to more than any real colour profile. */
async function inflate(bytes: Uint8Array): Promise<Uint8Array | null> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return join(parts);
      length += value.length;
      if (length > MAX_PROFILE_BYTES) {
        await reader.cancel();
        return null;
      }
      parts.push(value);
    }
  } catch {
    return null;
  }
}

async function addPng(b: Uint8Array, meta: NewMeta): Promise<Uint8Array> {
  const icc = meta.icc?.length ? meta.icc : null;
  const orientation = turned(meta.orientation) ? meta.orientation : null;
  // A profile and an sRGB chunk must not both be present.
  const colour = readable(chunksFrom(meta.pngColour ?? new Uint8Array(), 0)).filter(
    (c) => PNG_COLOUR.has(c.type) && !(icc && c.type === 'sRGB'),
  );
  if (!icc && !orientation && !colour.length) return new Uint8Array(b);

  const extra = colour.map((c) => c.raw);
  if (icc) extra.push(pngChunk('iCCP', join([ascii('icc\0\0'), await compress(icc)])));
  if (orientation) extra.push(pngChunk('eXIf', orientationTiff(orientation)));
  return rebuildPng(b, [...pngChunks(b)], extra, (type) =>
    (icc !== null && (type === 'iCCP' || type === 'sRGB')) ||
    (colour.length > 0 && PNG_COLOUR.has(type)) ||
    (orientation !== null && type === 'eXIf'),
  );
}

async function pngProfile(data: Uint8Array): Promise<Uint8Array | null> {
  // A name of up to 79 bytes, a zero, the compression method (0), then the data.
  const nameEnd = data.subarray(0, 80).indexOf(0);
  if (nameEnd < 0 || data[nameEnd + 1] !== 0) return null;
  return inflate(data.subarray(nameEnd + 2));
}

// WebP

type Part = { type: string; data: Uint8Array };

const ANIMATION = 0x02, EXIF = 0x08, ALPHA = 0x10, ICC = 0x20;
const WEBP_KEEP = new Set(['VP8X', 'ICCP', 'ANIM', 'ANMF', 'ALPH', 'VP8 ', 'VP8L']);
const FRAME_KEEP = new Set(['ALPH', 'VP8 ', 'VP8L']);

function* riffParts(b: Uint8Array, at: number, end: number): Generator<Part> {
  while (at < end) {
    if (end - at < 8) throw damaged();
    const length = u32le(b, at + 4);
    if (length > end - at - 8) throw damaged();
    const type = String.fromCharCode(...b.subarray(at, at + 4));
    yield { type, data: b.subarray(at + 8, at + 8 + length) };
    at += 8 + length + (length & 1);
  }
}

/** The chunks inside the stated RIFF length. Anything after it is never looked at. */
function webpParts(b: Uint8Array): Generator<Part> {
  if (!startsWith(b, 'RIFF') || !startsWith(b, 'WEBP', 8) || u32le(b, 4) < 4) throw damaged();
  return riffParts(b, 12, Math.min(8 + u32le(b, 4), b.length));
}

function riffChunk({ type, data }: Part): Uint8Array {
  const out = new Uint8Array(8 + data.length + (data.length & 1));
  out.set(ascii(type));
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

function webpFile(parts: Part[]): Uint8Array {
  const body = join([ascii('WEBP'), ...parts.map(riffChunk)]);
  const head = new Uint8Array(8);
  head.set(ascii('RIFF'));
  new DataView(head.buffer).setUint32(4, body.length, true);
  return join([head, body]);
}

/** Size and alpha flag from the start of a VP8 or VP8L chunk. */
function imageHeader(type: string, d: Uint8Array): (Size & { alpha: boolean }) | null {
  if (type === 'VP8 ' && d.length >= 10 && d[3] === 0x9d && d[4] === 0x01 && d[5] === 0x2a) {
    return { width: u16le(d, 6) & 0x3fff, height: u16le(d, 8) & 0x3fff, alpha: false };
  }
  if (type === 'VP8L' && d.length >= 5 && d[0] === 0x2f) {
    const bits = u32le(d, 1);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, alpha: ((bits >>> 28) & 1) === 1 };
  }
  return null;
}

/** The VP8X data of a simple file, which has none of its own. */
function newHeader(parts: Part[]): Uint8Array {
  for (const p of parts) {
    const image = imageHeader(p.type, p.data);
    if (!image || !image.width || !image.height) continue;
    const out = new Uint8Array(10);
    if (image.alpha || parts.some((q) => q.type === 'ALPH')) out[0] = ALPHA;
    const view = new DataView(out.buffer);
    // Two 24-bit numbers, each one less than the size. The sizes are 14 bits.
    view.setUint16(4, image.width - 1, true);
    view.setUint16(7, image.height - 1, true);
    return out;
  }
  throw damaged();
}

/** Puts the header first with flags that match the chunks, and EXIF last. */
function arrange(parts: Part[], orientation: number | null, icc: Uint8Array | null): Part[] {
  const old = parts.find((p) => p.type === 'VP8X');
  if (old && old.data.length < 10) throw damaged();
  const rest = parts.filter((p) => p.type !== 'VP8X');
  if (icc) rest.unshift({ type: 'ICCP', data: icc });
  if (orientation) rest.push({ type: 'EXIF', data: orientationTiff(orientation) });
  const hasProfile = rest.some((p) => p.type === 'ICCP');
  if (!old && !hasProfile && !orientation) return rest;

  const header = old ? new Uint8Array(old.data.subarray(0, 10)) : newHeader(rest);
  header[0] = (header[0]! & (ALPHA | ANIMATION)) | (hasProfile ? ICC : 0) | (rest.some((p) => p.type === 'EXIF') ? EXIF : 0);
  header.fill(0, 1, 4);
  return [{ type: 'VP8X', data: header }, ...rest];
}

/** A frame is a 16-byte header followed by chunks of its own, which can hide things too. */
function stripFrame(data: Uint8Array): Uint8Array {
  if (data.length < 16) throw damaged();
  const inside = [...riffParts(data, 16, data.length)].filter((p) => FRAME_KEEP.has(p.type));
  return join([data.subarray(0, 16), ...inside.map(riffChunk)]);
}

function stripWebp(b: Uint8Array): Uint8Array {
  let orientation = 1;
  const kept: Part[] = [];
  for (const p of webpParts(b)) {
    if (p.type === 'EXIF' && orientation === 1) orientation = orientationOf(p.data);
    if (!WEBP_KEEP.has(p.type)) continue;
    const data = p.type === 'ANMF' ? stripFrame(p.data) : p.type === 'ANIM' ? p.data.subarray(0, 6) : p.data;
    kept.push({ type: p.type, data });
  }
  return webpFile(arrange(kept, orientation === 1 ? null : orientation, null));
}

function addWebp(b: Uint8Array, meta: NewMeta): Uint8Array {
  const icc = meta.icc?.length ? meta.icc : null;
  const orientation = turned(meta.orientation) ? meta.orientation : null;
  if (!icc && !orientation) return new Uint8Array(b);
  const parts = [...webpParts(b)].filter((p) => !(icc && p.type === 'ICCP') && !(orientation && p.type === 'EXIF'));
  return webpFile(arrange(parts, orientation, icc));
}

// The four operations

/** The output pixels are RGB, so a CMYK or grey profile would ruin the colours. */
const rgbOnly = (icc: Uint8Array | null) => (icc && icc.length >= 128 && startsWith(icc, 'RGB ', 16) ? new Uint8Array(icc) : null);

/** Reads what it can. A damaged file gives the details found before the damage. */
export async function readMeta(bytes: Uint8Array, kind: Kind): Promise<Meta> {
  const meta: Meta = { orientation: 1, icc: null, pngColour: null, animated: false };
  let icc: Uint8Array | null = null;
  const orient = (exif: Uint8Array) => {
    if (meta.orientation === 1) meta.orientation = orientationOf(exif);
  };

  if (kind === 'jpeg') {
    const profile: Uint8Array[] = [];
    for (const s of readable(jpegSegments(bytes))) {
      if (isExif(s)) orient(s.data);
      else if (isProfile(s)) profile.push(s.data);
    }
    icc = joinProfile(profile);
  } else if (kind === 'png') {
    const colour: Uint8Array[] = [];
    let profileSeen = false;
    for (const c of readable(chunksFrom(bytes, startsWith(bytes, PNG_SIGNATURE) ? 8 : bytes.length))) {
      if (c.type === 'eXIf') orient(c.data);
      else if (c.type === 'iCCP' && !profileSeen) {
        // A file has one profile. Unpacking every copy would let a small file run for minutes.
        profileSeen = true;
        icc = await pngProfile(c.data);
      }
      else if (c.type === 'acTL') meta.animated = true;
      else if (PNG_COLOUR.has(c.type)) colour.push(c.raw);
    }
    if (colour.length) meta.pngColour = join(colour);
  } else {
    let parts: Part[] = [];
    try {
      parts = readable(webpParts(bytes));
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
    }
    for (const p of parts) {
      if (p.type === 'EXIF') orient(p.data);
      else if (p.type === 'ICCP') icc ??= p.data;
      else if (p.type === 'VP8X' && ((p.data[0] ?? 0) & ANIMATION) !== 0) meta.animated = true;
    }
  }

  meta.icc = rgbOnly(icc);
  return meta;
}

/** Puts a profile, colour chunks or an orientation into a finished file, replacing any it had. */
export async function addMeta(bytes: Uint8Array, kind: Kind, meta: NewMeta): Promise<Uint8Array> {
  if (kind === 'jpeg') return addJpeg(bytes, meta);
  if (kind === 'png') return addPng(bytes, meta);
  return addWebp(bytes, meta);
}

/**
 * The same picture with no EXIF (beyond orientation), XMP, IPTC, comments,
 * thumbnails or anything hidden after its end. Pixels are not touched.
 */
export function stripPrivate(bytes: Uint8Array, kind: Kind): Uint8Array {
  if (kind === 'jpeg') return stripJpeg(bytes);
  if (kind === 'png') return stripPng(bytes);
  return stripWebp(bytes);
}

function findSize(b: Uint8Array, kind: Kind): Size | null {
  if (kind === 'png') {
    if (b.length < 24 || !startsWith(b, PNG_SIGNATURE) || !startsWith(b, 'IHDR', 12)) return null;
    return { width: u32be(b, 16), height: u32be(b, 20) };
  }
  if (kind === 'jpeg') {
    for (const s of jpegSegments(b)) {
      const m = s.marker;
      // Start of frame. C4, C8 and CC are in the same range but are not frames.
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return s.data.length < 5 ? null : { width: u16be(s.data, 3), height: u16be(s.data, 1) };
      }
    }
    return null;
  }
  if (!startsWith(b, 'RIFF') || !startsWith(b, 'WEBP', 8)) return null;
  // Only the start of each chunk is needed, so the last one may be cut off.
  for (let at = 12; at + 8 <= b.length; ) {
    const type = String.fromCharCode(...b.subarray(at, at + 4));
    const length = u32le(b, at + 4);
    const data = b.subarray(at + 8, at + 8 + length);
    if (type === 'VP8X') return data.length < 10 ? null : { width: u24le(data, 4) + 1, height: u24le(data, 7) + 1 };
    if (type === 'VP8 ' || type === 'VP8L') {
      const image = imageHeader(type, data);
      return image && { width: image.width, height: image.height };
    }
    at += 8 + length + (length & 1);
  }
  return null;
}

/** The stored width and height, before any turning, from the first 256 KB. */
export function readSize(head: Uint8Array, kind: Kind): Size | null {
  try {
    const size = findSize(head.subarray(0, HEAD_BYTES), kind);
    return size && size.width > 0 && size.height > 0 ? size : null;
  } catch (e) {
    if (e instanceof RangeError) return null;
    throw e;
  }
}
