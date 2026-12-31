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

export function makeZip(files: { path: string; bytes: Uint8Array }[]): Blob {
  if (files.length > MAX_FILES) throw new RangeError('too many files for one zip');
  const encoder = new TextEncoder();
  const names = files.map((f) => encoder.encode(f.path));
  // Checked before any checksum is worked out.
  let total = END;
  files.forEach((f, i) => {
    if (names[i]!.length > 0xffff) throw new RangeError('file name too long for a zip');
    total += LOCAL + CENTRAL + 2 * names[i]!.length + f.bytes.length;
  });
  if (total > MAX_BYTES) throw new RangeError('too much for one zip');

  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  files.forEach((f, i) => {
    const name = names[i]!;
    const crc = crc32(f.bytes);
    const size = f.bytes.length;
    const local = record(LOCAL, name, [
      [0, 4, 0x04034b50], [4, 2, 20], [6, 2, UTF8_NAMES], [12, 2, DATE_1980_01_01],
      [14, 4, crc], [18, 4, size], [22, 4, size], [26, 2, name.length],
    ]);
    directory.push(record(CENTRAL, name, [
      [0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [8, 2, UTF8_NAMES], [14, 2, DATE_1980_01_01],
      [16, 4, crc], [20, 4, size], [24, 4, size], [28, 2, name.length], [42, 4, offset],
    ]));
    parts.push(local, f.bytes);
    offset += local.length + size;
  });

  const length = directory.reduce((sum, d) => sum + d.length, 0);
  const end = record(END, new Uint8Array(), [
    [0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, length], [16, 4, offset],
  ]);
  // The Blob takes the pictures as they are, so they are not copied into one big array first.
  return new Blob([...parts, ...directory, end] as BlobPart[], { type: 'application/zip' });
}
