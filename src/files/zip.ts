/**
 * A zip file with everything stored as it is: pictures are compressed already.
 * No zip64, so the limits below are the format's own.
 */
import { crc32 } from './bytes.ts';

const MAX_FILES = 65_534;
/** The largest 32-bit number is reserved to mean "see the zip64 record". */
const MAX_BYTES = 0xfffffffe;
const UTF8_NAMES = 0x0800;
const DATE_1980_01_01 = 0x0021;
/** Says "made on Unix". Marked as DOS, `unzip` on Linux garbles every name that isn't plain English. */
const MADE_ON_UNIX = (3 << 8) | 20;
/** An ordinary file that its owner can change and everyone can read, as Unix writes it. */
const ORDINARY_FILE = 0o100644 * 0x10000;
const LOCAL = 30, CENTRAL = 46, END = 22;

/** A record of little-endian fields, followed by the file name. */
function record(size: number, name: Uint8Array, fields: [at: number, bytes: 2 | 4, value: number][]): Uint8Array {
  const out = new Uint8Array(size + name.length);
  const view = new DataView(out.buffer);
  for (const [at, bytes, value] of fields) {
    if (bytes === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
  }
  out.set(name, size);
  return out;
}

/** Reads one picture at a time, for its checksum, and refuses what won't fit before reading any. */
export async function makeZip(files: { path: string; blob: Blob }[]): Promise<Blob> {
  if (files.length > MAX_FILES) throw new RangeError('too many files for one zip');
  const encoder = new TextEncoder();
  const names = files.map((f) => encoder.encode(f.path));
  // Checked before any checksum is worked out.
  let total = END;
  files.forEach((f, i) => {
    if (names[i]!.length > 0xffff) throw new RangeError('file name too long for a zip');
    total += LOCAL + CENTRAL + 2 * names[i]!.length + f.blob.size;
  });
  if (total > MAX_BYTES) throw new RangeError('too much for one zip');

  const parts: BlobPart[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const [i, { blob }] of files.entries()) {
    const name = names[i]!;
    const size = blob.size;
    const crc = size ? crc32(new Uint8Array(await blob.arrayBuffer())) : 0;
    const local = record(LOCAL, name, [
      [0, 4, 0x04034b50], [4, 2, 20], [6, 2, UTF8_NAMES], [12, 2, DATE_1980_01_01],
      [14, 4, crc], [18, 4, size], [22, 4, size], [26, 2, name.length],
    ]);
    directory.push(record(CENTRAL, name, [
      [0, 4, 0x02014b50], [4, 2, MADE_ON_UNIX], [6, 2, 20], [8, 2, UTF8_NAMES], [14, 2, DATE_1980_01_01],
      [16, 4, crc], [20, 4, size], [24, 4, size], [28, 2, name.length], [38, 4, ORDINARY_FILE], [42, 4, offset],
    ]));
    parts.push(local as Uint8Array<ArrayBuffer>, blob);
    offset += local.length + size;
  }

  const length = directory.reduce((sum, d) => sum + d.length, 0);
  const end = record(END, new Uint8Array(), [
    [0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, length], [16, 4, offset],
  ]);
  // Made from the pictures' own Blobs, so the browser never needs the whole zip in memory.
  return new Blob([...parts, ...directory, end] as BlobPart[], { type: 'application/zip' });
}
