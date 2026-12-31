/**
 * Picture metadata: reading it, carrying it over and removing private details.
 *
 * Removal works from lists of what to keep, so anything unknown is dropped.
 * Files may be damaged or hostile: every length is checked against the bytes
 * that are left, and damage is always a DamagedError.
 */
import type { Kind } from '../engine/types.ts';
import { ascii, crc32, join, startsWith, u16be, u16le, u24le, u32be, u32le } from './bytes.ts';

export type Meta = {
  orientation: number;
  icc: Uint8Array | null;
  pngColour: Uint8Array | null;
  animated: boolean;
  /** The pixels are stored exactly: always in PNG, never in JPEG, sometimes in WebP. */
  lossless: boolean;
};
type NewMeta = { icc: Uint8Array | null; pngColour?: Uint8Array | null; orientation?: number };
type Size = { width: number; height: number };

const HEAD_BYTES = 256 * 1024;
const MAX_PROFILE_BYTES = 16_000_000;

/** The file is not what it should be. Not a RangeError, which is what running out of memory throws. */
export class DamagedError extends Error {
  constructor() {
    super('damaged picture');
    this.name = 'DamagedError';
  }
}
const damaged = () => new DamagedError();

/** Items up to the first damaged one, for readers that can work with part of a file. */
function* readable<T>(items: Iterable<T>): Generator<T> {
  try {
    yield* items;
  } catch (e) {
    if (!(e instanceof DamagedError)) throw e;
  }
}

/**
 * The new file, written as the old one is read. A crafted file can hold millions
 * of tiny blocks, so none of them are collected, and neighbours are copied together.
 */
class Output {
  private readonly source: Uint8Array;
  private readonly buffer: Uint8Array;
  private readonly view: DataView;
  private from = 0;
  private to = 0;
  private written = 0;

  /** Including what is still waiting to be copied. */
  get length(): number {
    return this.written + this.to - this.from;
  }

  constructor(source: Uint8Array, extra = 128) {
    this.source = source;
    this.buffer = new Uint8Array(source.length + extra);
    this.view = new DataView(this.buffer.buffer);
  }

  /** Copies a range of the old file. */
  keep(from: number, to: number): void {
    if (from !== this.to) {
      this.flush();
      this.from = from;
    }
    this.to = to;
  }

  add(bytes: Uint8Array): void {
    this.flush();
    this.buffer.set(bytes, this.written);
    this.written += bytes.length;
  }

  private flush(): void {
    if (this.to === this.from) return;
    this.buffer.set(this.source.subarray(this.from, this.to), this.written);
    this.written += this.to - this.from;
    this.from = this.to;
  }

  /** Writes a length field once the length is known. */
  patch(at: number, value: number): void {
    this.flush();
    this.view.setUint32(at, value, true);
  }

  bytes(): Uint8Array {
    this.flush();
    return this.buffer.slice(0, this.written);
  }
}

/**
 * A piece of the file: where it is, and where its data is. A view of the data is
 * only made when something reads it, which matters with millions of pieces.
 */
class Block<T> {
  readonly type: T;
  readonly start: number;
  readonly end: number;
  private readonly source: Uint8Array;
  private readonly from: number;
  private readonly to: number;

  constructor(type: T, source: Uint8Array, start: number, end: number, from: number, to: number) {
    this.type = type;
    this.source = source;
    this.start = start;
    this.end = end;
    this.from = from;
    this.to = to;
  }

  get length(): number {
    return this.to - this.from;
  }

  get data(): Uint8Array {
    return this.source.subarray(this.from, this.to);
  }

  get raw(): Uint8Array {
    return this.source.subarray(this.start, this.end);
  }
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
    const bytes = u32(at + 4) * (type === 3 ? 2 : 4);
    if ((type !== 3 && type !== 4) || bytes === 0) return 1;
    // Up to four bytes of values sit in the entry itself; more are elsewhere. The first one counts.
    const where = bytes <= 4 ? at + 8 : u32(at + 8);
    if (where + (type === 3 ? 2 : 4) > t.length) return 1;
    const value = type === 3 ? u16(where) : u32(where);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}

/** A big-endian TIFF block holding the orientation and nothing else. */
const orientationTiff = (o: number) =>
  Uint8Array.of(0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0);

const turned = (o: number | undefined): o is number => o !== undefined && Number.isInteger(o) && o >= 2 && o <= 8;

// JPEG

/** A marker with its data. A scan also covers the compressed data that follows it. */
type Segment = Block<number>;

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
      yield new Block(marker, b, at, at + 2, at + 2, at + 2);
      if (marker === 0xd9) return;
      at += 2;
    } else {
      if (at + 4 > b.length) throw damaged();
      const length = u16be(b, at + 2);
      if (length < 2 || length > b.length - at - 2) throw damaged();
      let end = at + 2 + length;
      if (marker === 0xda) end = scanEnd(b, end);
      yield new Block(marker, b, at, end, at + 4, at + 2 + length);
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

const isExif = (s: Segment) => s.type === 0xe1 && startsWith(s.data, 'Exif\0\0');
const isProfile = (s: Segment) => s.type === 0xe2 && s.length >= 14 && startsWith(s.data, 'ICC_PROFILE\0');
const exifSegment = (o: number) => segment(0xe1, ascii('Exif\0\0'), orientationTiff(o));

/** What the decoders read: the first EXIF block and the profile parts, all before the first scan. */
function jpegHeader(b: Uint8Array): { orientation: number; icc: Uint8Array | null } {
  let orientation: number | null = null;
  const profile = new ProfileParts();
  for (const s of readable(jpegSegments(b))) {
    if (s.type === 0xda) break;
    if (isExif(s)) orientation ??= orientationOf(s.data);
    else if (isProfile(s)) profile.add(s.data);
  }
  return { orientation: orientation ?? 1, icc: cleanProfile(profile.joined()) };
}

/** Frames, tables, restart markers, scans and the end. DE and DF belong to hierarchical files only. */
const isStructure = (m: number) => (m >= 0xc0 && m <= 0xcf && m !== 0xc8) || (m >= 0xd0 && m <= 0xd7) || (m >= 0xd9 && m <= 0xdb);

/** After the first scan: more scans, restarts and the end, and tables only if a scan follows. */
const keptLater = (m: number, beforeLastScan: boolean) =>
  m === 0xda || (m >= 0xd0 && m <= 0xd9) || (beforeLastScan && (m === 0xc4 || m === 0xcc || m === 0xdb));

function stripJpeg(b: Uint8Array): Uint8Array {
  const header = jpegHeader(b);
  const out = new Output(b);
  out.keep(0, 2);
  let exif = header.orientation === 1 ? null : exifSegment(header.orientation);
  let { icc } = header;
  let jfif = false, adobe = false, scans = 0, previous = 0;
  // A table after the last scan is for nothing, so it could hold anything.
  let lastScan = 0;
  for (const s of jpegSegments(b)) {
    if (s.type === 0xda) lastScan = s.start;
    else if (s.type === 0xd8 && lastScan) break;
  }
  // The orientation goes before the first thing written, except a JFIF header.
  const placeExif = () => {
    if (exif) out.add(exif);
    exif = null;
  };

  for (const s of jpegSegments(b)) {
    const m = s.type;
    const afterFirstScan = scans === 1 && previous === 0xda;
    previous = m;
    // A second picture starting where the end marker should be.
    if (m === 0xd8 && scans) break;

    if (m === 0xe0) {
      // The JFIF header, without its thumbnail. Other APP0 blocks hold thumbnails too.
      if (!jfif && !scans && s.length >= 14 && startsWith(s.data, 'JFIF\0')) {
        jfif = true;
        out.add(segment(m, s.data.subarray(0, 12), Uint8Array.of(0, 0)));
      }
    } else if (m === 0xee) {
      // Adobe's colour transform flag, which decoders need.
      if (!adobe && !scans && s.length >= 12 && startsWith(s.data, 'Adobe')) {
        adobe = true;
        placeExif();
        out.add(segment(m, s.data.subarray(0, 12)));
      }
    } else if (m === 0xe2) {
      // The profile is written again from its joined parts, where the first part was.
      if (icc && !scans && isProfile(s)) {
        placeExif();
        for (const part of profileSegments(icc)) out.add(part);
        icc = null;
      }
    } else if (
      (isStructure(m) && (!scans || keptLater(m, s.start < lastScan))) ||
      (m === 0xdd && s.length === 2 && (!scans || s.start < lastScan)) || // restart interval
      (m === 0xdc && s.length === 2 && afterFirstScan) // number of lines, given late
    ) {
      placeExif();
      out.keep(s.start, s.end);
      if (m === 0xda) scans++;
    }
    // Everything else is left out: the other APPn blocks, comments and reserved markers.
  }
  placeExif();
  return out.bytes();
}

function profileSegments(icc: Uint8Array): Uint8Array[] {
  const most = 65_519;
  const count = Math.ceil(icc.length / most);
  if (count > 255) throw new Error('colour profile too large for JPEG');
  return Array.from({ length: count }, (_, i) =>
    segment(0xe2, ascii('ICC_PROFILE\0'), Uint8Array.of(i + 1, count), icc.subarray(i * most, (i + 1) * most)),
  );
}

function addJpeg(b: Uint8Array, meta: NewMeta): Uint8Array {
  const icc = meta.icc?.length ? meta.icc : null;
  const orientation = turned(meta.orientation) ? meta.orientation : null;
  if (!icc && !orientation) return new Uint8Array(b);

  const added = [...(orientation ? [exifSegment(orientation)] : []), ...(icc ? profileSegments(icc) : [])];
  const first: Segment | undefined = jpegSegments(b).next().value;
  let from = first?.type === 0xe0 && first.start === 2 ? first.end : 2;
  const out = new Output(b, added.reduce((sum, part) => sum + part.length, 0));
  out.keep(0, from);
  for (const part of added) out.add(part);
  for (const s of jpegSegments(b)) {
    if ((orientation && isExif(s)) || (icc && isProfile(s))) {
      out.keep(from, s.start);
      from = s.end;
    }
  }
  out.keep(from, b.length);
  return out.bytes();
}

/**
 * The parts of a split profile, in any order. A part repeated byte for byte is
 * ignored, since some programs write the whole profile twice. It holds at most
 * 255 parts, however many the file has.
 */
class ProfileParts {
  private readonly ordered: Uint8Array[] = [];
  private total = 0;
  private found = 0;
  private broken = false;

  add(part: Uint8Array): void {
    const n = part[12]!;
    const of = part[13]!;
    this.total ||= of;
    if (of !== this.total || n < 1 || n > of) {
      this.broken = true;
      return;
    }
    const data = part.subarray(14);
    const before = this.ordered[n - 1];
    if (!before) {
      this.ordered[n - 1] = data;
      this.found++;
    } else if (before.length !== data.length || !before.every((byte, i) => byte === data[i])) {
      this.broken = true;
    }
  }

  /** Null unless every part is there and none disagree. */
  joined(): Uint8Array | null {
    return !this.broken && this.total && this.found === this.total ? join(this.ordered) : null;
  }
}

/**
 * A colour profile cut to the length it states, or null for something that is not one.
 * It has a 128-byte header marked "acsp", then a table of the tags inside it.
 * No real profile is anywhere near the largest size allowed.
 */
function cleanProfile(icc: Uint8Array | null): Uint8Array | null {
  if (!icc || icc.length < 132 || !startsWith(icc, 'acsp', 36)) return null;
  const length = u32be(icc, 0);
  if (length < 132 || length > icc.length || length > MAX_PROFILE_BYTES) return null;
  const table = 132 + 12 * u32be(icc, 128);
  if (table > length) return null;
  for (let at = 132; at < table; at += 12) {
    const start = u32be(icc, at + 4);
    if (start < table || u32be(icc, at + 8) > length - start) return null;
  }
  return icc.subarray(0, length);
}

// PNG

type Chunk = Block<string>;

const PNG_SIGNATURE = '\x89PNG\r\n\x1a\n';
/** Chunks that affect how the picture looks or moves. Everything else is left out. */
const PNG_KEEP = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'mDCV', 'cLLI',
  'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT',
]);
const PNG_COLOUR = new Set(['sRGB', 'gAMA', 'cHRM', 'cICP']);
/** These may appear many times. Only the first of any other chunk is read. */
const PNG_REPEATS = new Set(['IDAT', 'fcTL', 'fdAT']);
const PNG_LENGTHS: Record<string, number> = {
  IHDR: 13, sRGB: 1, gAMA: 4, cHRM: 32, cICP: 4, pHYs: 9, mDCV: 24, cLLI: 8, acTL: 8, fcTL: 26,
};

/** What the rules for the later chunks depend on. */
type Header = { depth: number; colourType: number; colours: number; animated: boolean };

/** True if the chunk has exactly the shape the PNG standard gives it, so nothing can ride along. */
function wellFormed({ type, length: n }: Chunk, h: Header): boolean {
  // By colour type: 0 grey, 2 full colour, 3 palette, 4 grey with alpha, 6 full colour with alpha.
  if (type === 'sBIT') return n === [1, 0, 3, 3, 2, 0, 4][h.colourType];
  if (type === 'bKGD') return n === [2, 0, 6, 1, 2, 0, 6][h.colourType];
  if (type === 'tRNS') return h.colourType === 3 ? n >= 1 && n <= h.colours : n === [2, 0, 6][h.colourType];
  if (type === 'fdAT') return h.animated && n >= 4;
  if (type === 'fcTL' && !h.animated) return false;
  return PNG_LENGTHS[type] === undefined || n === PNG_LENGTHS[type];
}

function* chunksFrom(b: Uint8Array, at: number): Generator<Chunk> {
  while (at < b.length) {
    if (b.length - at < 12) throw damaged();
    const length = u32be(b, at);
    if (length > b.length - at - 12) throw damaged();
    const type = String.fromCharCode(b[at + 4]!, b[at + 5]!, b[at + 6]!, b[at + 7]!);
    yield new Block(type, b, at, at + 12 + length, at + 8, at + 8 + length);
    if (type === 'IEND') return;
    at += 12 + length;
  }
}

function pngChunks(b: Uint8Array): Generator<Chunk> {
  if (!startsWith(b, PNG_SIGNATURE)) throw damaged();
  return chunksFrom(b, 8);
}

/** The chunks worth reading: well formed, and only the first of those that must not repeat. */
function* sound(chunks: Iterable<Chunk>): Generator<Chunk> {
  const header: Header = { depth: 8, colourType: 6, colours: 0, animated: false };
  const seen = new Set<string>();
  let pixels = false;
  for (const c of chunks) {
    if (!PNG_KEEP.has(c.type) || seen.has(c.type) || !wellFormed(c, header)) continue;
    pixels ||= c.type === 'IDAT';
    // Only this many frames, promised before the pixels, make a picture move. In a still
    // one, the frames that no program shows are left out with it.
    if (c.type === 'acTL' && (pixels || u32be(c.data, 0) < 2)) continue;
    if (!PNG_REPEATS.has(c.type)) seen.add(c.type);
    if (c.type === 'IHDR') {
      header.depth = c.data[8]!;
      header.colourType = c.data[9]!;
    } else if (c.type === 'PLTE') {
      // Only a palette picture needs one. In full colour it is a mere suggestion.
      if (header.colourType !== 3) continue;
      header.colours = c.length / 3;
      if (!Number.isInteger(header.colours) || header.colours < 1 || header.colours > Math.min(256, 2 ** header.depth)) {
        throw damaged();
      }
    } else if (c.type === 'acTL') {
      header.animated = true;
    }
    yield c;
  }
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

/** The compressed profile inside an iCCP chunk: a name of up to 79 bytes, a zero, method 0, then the data. */
function profileData(data: Uint8Array): Uint8Array | null {
  const nameEnd = data.subarray(0, 80).indexOf(0);
  if (nameEnd < 0 || data[nameEnd + 1] !== 0) return null;
  const z = data.subarray(nameEnd + 2);
  // The two bytes every zlib stream starts with.
  return z.length > 2 && (z[0]! & 15) === 8 && u16be(z, 0) % 31 === 0 ? z : null;
}

/** Writes the chunks that pass, with new ones straight after IHDR, where colour chunks have to be. */
function rebuildPng(b: Uint8Array, extra: Uint8Array[], chunks: Iterable<Chunk>, write: (out: Output, c: Chunk) => void): Uint8Array {
  const out = new Output(b, extra.reduce((sum, c) => sum + c.length, 128));
  out.keep(0, 8);
  let first = true;
  for (const c of chunks) {
    if (first && (c.type !== 'IHDR' || c.length !== 13)) throw damaged();
    write(out, c);
    if (first) for (const e of extra) out.add(e);
    first = false;
  }
  if (first) throw damaged();
  return out.bytes();
}

function stripPng(b: Uint8Array): Uint8Array {
  let orientation = 1;
  // Read to the end, so that a damaged file is refused here.
  let exifSeen = false;
  for (const c of pngChunks(b)) {
    if (c.type === 'eXIf' && !exifSeen) {
      exifSeen = true;
      orientation = orientationOf(c.data);
    }
  }
  const extra = orientation === 1 ? [] : [pngChunk('eXIf', orientationTiff(orientation))];
  return rebuildPng(b, extra, sound(pngChunks(b)), (out, c) => {
    // IEND has no data, so anything in it is something else.
    if (c.type === 'IEND' && c.length) out.add(pngChunk('IEND', new Uint8Array()));
    else if (c.type === 'iCCP') {
      const z = profileData(c.data);
      if (z && startsWith(c.data, 'icc\0')) out.keep(c.start, c.end);
      else if (z) out.add(pngChunk('iCCP', join([ascii('icc\0\0'), z])));
    } else out.keep(c.start, c.end);
  });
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
  } catch (e) {
    if (e instanceof RangeError) throw e; // no memory, which says nothing about the data
    return null;
  }
}

async function addPng(b: Uint8Array, meta: NewMeta): Promise<Uint8Array> {
  const icc = meta.icc?.length ? meta.icc : null;
  const orientation = turned(meta.orientation) ? meta.orientation : null;
  const extra: Uint8Array[] = [];
  const written = new Set<string>();
  for (const c of readable(chunksFrom(meta.pngColour ?? new Uint8Array(), 0))) {
    // A profile and an sRGB chunk must not both be present.
    if (!PNG_COLOUR.has(c.type) || written.has(c.type) || c.length !== PNG_LENGTHS[c.type] || (icc && c.type === 'sRGB')) {
      continue;
    }
    written.add(c.type);
    extra.push(c.raw);
  }
  const colour = extra.length > 0;
  if (!icc && !orientation && !colour) return new Uint8Array(b);

  if (icc) extra.push(pngChunk('iCCP', join([ascii('icc\0\0'), await compress(icc)])));
  if (orientation) extra.push(pngChunk('eXIf', orientationTiff(orientation)));
  return rebuildPng(b, extra, pngChunks(b), (out, c) => {
    const replaced =
      (icc !== null && (c.type === 'iCCP' || c.type === 'sRGB')) ||
      (colour && PNG_COLOUR.has(c.type)) ||
      (orientation !== null && c.type === 'eXIf');
    if (!replaced) out.keep(c.start, c.end);
  });
}

async function pngProfile(data: Uint8Array): Promise<Uint8Array | null> {
  const z = profileData(data);
  return z && inflate(z);
}

// WebP

type Part = Block<string>;

const ANIMATION = 0x02, EXIF = 0x08, ALPHA = 0x10, ICC = 0x20;

function* riffParts(b: Uint8Array, at: number, end: number): Generator<Part> {
  while (at < end) {
    if (end - at < 8) throw damaged();
    const length = u32le(b, at + 4);
    if (length > end - at - 8) throw damaged();
    const type = String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);
    yield new Block(type, b, at, at + 8 + length, at + 8, at + 8 + length);
    at += 8 + length + (length & 1);
  }
}

/** The chunks inside the stated RIFF length. Anything after it is never looked at. */
function* webpParts(b: Uint8Array): Generator<Part> {
  if (!startsWith(b, 'RIFF') || !startsWith(b, 'WEBP', 8) || u32le(b, 4) < 4) throw damaged();
  yield* riffParts(b, 12, Math.min(8 + u32le(b, 4), b.length));
}

function writeChunk(out: Output, type: string, data: Uint8Array): void {
  const head = new Uint8Array(8);
  head.set(ascii(type));
  new DataView(head.buffer).setUint32(4, data.length, true);
  out.add(head);
  out.add(data);
  if (data.length & 1) out.add(Uint8Array.of(0));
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

/** What has to be known before the first chunk can be written. */
function webpHeader(b: Uint8Array) {
  let vp8x: Uint8Array | null = null;
  let exif: Uint8Array | null = null;
  let icc: Uint8Array | null = null;
  let image: (Size & { alpha: boolean }) | null = null;
  let alphaChunk = false;
  // Reads every chunk, so that a damaged file is refused here.
  for (const p of webpParts(b)) {
    if (p.type === 'VP8X') vp8x ??= p.data;
    else if (p.type === 'EXIF') exif ??= p.data;
    else if (p.type === 'ICCP') icc ??= p.data;
    else if (p.type === 'ALPH') alphaChunk = true;
    else if (!image && (p.type === 'VP8 ' || p.type === 'VP8L')) image = imageHeader(p.type, p.data);
  }
  if (vp8x && vp8x.length < 10) throw damaged();
  return { vp8x, exif, icc, image, alphaChunk };
}

/** Starts a WebP file, with a VP8X chunk if there was one or one is now needed. */
function startWebp(
  out: Output,
  { vp8x, image, alphaChunk }: ReturnType<typeof webpHeader>,
  profile: boolean,
  exif: boolean,
): void {
  out.add(ascii('RIFF\0\0\0\0WEBP'));
  if (!vp8x && !profile && !exif) return;
  const data = new Uint8Array(10);
  if (vp8x) {
    data.set(vp8x.subarray(4, 10), 4);
    data[0] = vp8x[0]! & (ALPHA | ANIMATION);
  } else {
    if (!image || !image.width || !image.height) throw damaged();
    if (image.alpha || alphaChunk) data[0] = ALPHA;
    const view = new DataView(data.buffer);
    // Two 24-bit numbers, each one less than the size. The sizes are 14 bits.
    view.setUint16(4, image.width - 1, true);
    view.setUint16(7, image.height - 1, true);
  }
  data[0] = data[0]! | (profile ? ICC : 0) | (exif ? EXIF : 0);
  writeChunk(out, 'VP8X', data);
}

function finishWebp(out: Output): Uint8Array {
  out.patch(4, out.length - 8);
  return out.bytes();
}

/** Keeps one picture and, before a lossy one, its alpha chunk. */
function onePicture(out: Output, extended: boolean) {
  let alpha: Uint8Array | null = null;
  let done = false;
  return (p: Part) => {
    if (done) return;
    if (p.type === 'ALPH' && extended) alpha ??= p.data;
    if (p.type !== 'VP8 ' && p.type !== 'VP8L') return;
    if (alpha && p.type === 'VP8 ') writeChunk(out, 'ALPH', alpha);
    writeChunk(out, p.type, p.data);
    done = true;
  };
}

const FRAME_HEAD = ascii('ANMF\0\0\0\0');

/** A frame is a 16-byte header followed by chunks of its own, which can hide things too. */
function writeFrame(out: Output, data: Uint8Array): void {
  if (data.length < 16) throw damaged();
  const start = out.length;
  out.add(FRAME_HEAD);
  out.add(data.subarray(0, 16));
  const picture = onePicture(out, true);
  for (const p of riffParts(data, 16, data.length)) picture(p);
  out.patch(start + 4, out.length - start - 8);
}

function stripWebp(b: Uint8Array): Uint8Array {
  const header = webpHeader(b);
  const orientation = header.exif ? orientationOf(header.exif) : 1;
  const icc = cleanProfile(header.icc);
  const animated = header.vp8x !== null && (header.vp8x[0]! & ANIMATION) !== 0;

  const out = new Output(b);
  startWebp(out, header, icc !== null, orientation !== 1);
  if (icc) writeChunk(out, 'ICCP', icc);
  const picture = onePicture(out, header.vp8x !== null);
  let settings = false;
  for (const p of webpParts(b)) {
    if (!animated) picture(p);
    else if (p.type === 'ANMF') writeFrame(out, p.data);
    else if (p.type === 'ANIM' && !settings) {
      writeChunk(out, 'ANIM', p.data.subarray(0, 6));
      settings = true;
    }
  }
  if (orientation !== 1) writeChunk(out, 'EXIF', orientationTiff(orientation));
  return finishWebp(out);
}

function addWebp(b: Uint8Array, meta: NewMeta): Uint8Array {
  const icc = meta.icc?.length ? meta.icc : null;
  const orientation = turned(meta.orientation) ? meta.orientation : null;
  if (!icc && !orientation) return new Uint8Array(b);

  const header = webpHeader(b);
  const replaced = (type: string) => type === 'VP8X' || (icc !== null && type === 'ICCP') || (orientation !== null && type === 'EXIF');
  const out = new Output(b, (icc?.length ?? 0) + 128);
  startWebp(out, header, icc !== null || header.icc !== null, orientation !== null || header.exif !== null);
  if (icc) writeChunk(out, 'ICCP', icc);
  for (const p of webpParts(b)) {
    if (replaced(p.type)) continue;
    // Copied with its padding byte, which the last chunk of a file may lack.
    const next = p.end + (p.length & 1);
    if (next <= b.length) out.keep(p.start, next);
    else writeChunk(out, p.type, p.data);
  }
  if (orientation) writeChunk(out, 'EXIF', orientationTiff(orientation));
  return finishWebp(out);
}

// The four operations

/** The output pixels are RGB, so a CMYK or grey profile would ruin the colours. */
const rgbOnly = (icc: Uint8Array | null) => (icc && startsWith(icc, 'RGB ', 16) ? new Uint8Array(icc) : null);

/** Reads what it can. A damaged file gives the details found before the damage. */
export async function readMeta(bytes: Uint8Array, kind: Kind): Promise<Meta> {
  const meta: Meta = { orientation: 1, icc: null, pngColour: null, animated: false, lossless: kind === 'png' };
  let icc: Uint8Array | null = null;
  // Only the first EXIF block counts, as in the decoders, whatever is in it.
  let exif: Uint8Array | null = null;

  if (kind === 'jpeg') {
    ({ orientation: meta.orientation, icc } = jpegHeader(bytes));
  } else if (kind === 'png') {
    const colour: Uint8Array[] = [];
    let profile: Uint8Array | null = null;
    const start = startsWith(bytes, PNG_SIGNATURE) ? 8 : bytes.length;
    for (const c of readable(chunksFrom(bytes, start))) if (c.type === 'eXIf') exif ??= c.data;
    for (const c of readable(sound(chunksFrom(bytes, start)))) {
      if (c.type === 'iCCP') profile = c.data;
      else if (c.type === 'acTL') meta.animated = true;
      else if (PNG_COLOUR.has(c.type)) colour.push(c.raw);
    }
    // A file has one profile. Unpacking every copy would let a small file run for minutes.
    if (profile) icc = cleanProfile(await pngProfile(profile));
    if (colour.length) meta.pngColour = join(colour);
  } else {
    let profile: Uint8Array | null = null;
    let picture: string | null = null;
    for (const p of readable(webpParts(bytes))) {
      if (p.type === 'EXIF') exif ??= p.data;
      else if (p.type === 'ICCP') profile ??= p.data;
      else if (p.type === 'VP8X' && ((p.data[0] ?? 0) & ANIMATION) !== 0) meta.animated = true;
      else if (p.type === 'VP8 ' || p.type === 'VP8L') picture ??= p.type;
    }
    meta.lossless = picture === 'VP8L';
    icc = cleanProfile(profile);
  }

  if (exif) meta.orientation = orientationOf(exif);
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
 *
 * Not covered: bytes hidden inside the compressed picture data itself, such as
 * after the end of a PNG's zlib stream or inside a JPEG scan. Finding them
 * would mean decoding the picture. A quantisation or Huffman table that no
 * component uses is kept too, because table contents are not read.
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
      const m = s.type;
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
    if (e instanceof DamagedError) return null;
    throw e;
  }
}
