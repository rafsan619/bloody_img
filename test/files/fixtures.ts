import { readFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import sharp from 'sharp';
import { chunk } from '../core/helpers.ts';

export const corpus = (f: string) => readFileSync('test/corpus/' + f);
export const latin = (s: string) => Buffer.from(s, 'latin1');

const picture = () => sharp(corpus('photo-goose.jpg')).resize(64, 48);
export const jpeg = () => picture().jpeg().toBuffer();
export const png = () => picture().png().toBuffer();
export const webp = (o?: { lossless?: boolean }) => picture().webp(o).toBuffer();

/** One JPEG marker segment. */
export function segment(marker: number, data: Uint8Array): Buffer {
  const out = Buffer.alloc(4 + data.length);
  out.set([0xff, marker]);
  out.writeUInt16BE(data.length + 2, 2);
  out.set(data, 4);
  return out;
}

/** Puts segments straight after the start-of-image marker. */
export const inJpeg = (file: Buffer, ...parts: Buffer[]) => Buffer.concat([file.subarray(0, 2), ...parts, file.subarray(2)]);

/** Puts chunks straight after IHDR. */
export const inPng = (file: Buffer, ...chunks: Buffer[]) => Buffer.concat([file.subarray(0, 33), ...chunks, file.subarray(33)]);
export const pngChunk = chunk;
export const badCrc = (type: string, data: Uint8Array) => {
  const c = chunk(type, data);
  c.writeUInt32BE((crc32(c) ^ 1) >>> 0, c.length - 4);
  return c;
};

export function riffChunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(8 + data.length + (data.length & 1));
  out.write(type, 0, 'latin1');
  out.writeUInt32LE(data.length, 4);
  out.set(data, 8);
  return out;
}

export function riff(...chunks: Buffer[]): Buffer {
  const body = Buffer.concat([latin('WEBP'), ...chunks]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

export function webpChunks(file: Uint8Array): { type: string; data: Buffer }[] {
  const b = Buffer.from(file);
  const out = [];
  for (let at = 12; at + 8 <= b.length; ) {
    const size = b.readUInt32LE(at + 4);
    out.push({ type: b.toString('latin1', at, at + 4), data: b.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size & 1);
  }
  return out;
}

/** A TIFF block with one SHORT entry, in either byte order. */
export function tiff(orientation: number, little = false, tag = 0x0112): Buffer {
  const b = Buffer.alloc(26);
  b.write(little ? 'II' : 'MM', 0);
  const u16 = (v: number, at: number) => (little ? b.writeUInt16LE(v, at) : b.writeUInt16BE(v, at));
  const u32 = (v: number, at: number) => (little ? b.writeUInt32LE(v, at) : b.writeUInt32BE(v, at));
  u16(42, 2);
  u32(8, 4);
  u16(1, 8);
  u16(tag, 10);
  u16(3, 12);
  u32(1, 14);
  u16(orientation, 18);
  return b;
}
export const exifSegment = (t: Buffer) => segment(0xe1, Buffer.concat([latin('Exif\0\0'), t]));

export const pixels = (b: Uint8Array) => sharp(b, { ignoreIcc: true }).raw().toBuffer();

/** A real RGB profile, padded to any size, or renamed to another colour space. */
export async function profile(size?: number, space = 'RGB '): Promise<Buffer> {
  const real = (await sharp(corpus('odd-p3.jpg')).metadata()).icc!;
  const out = Buffer.alloc(size ?? real.length);
  real.copy(out);
  for (let i = real.length; i < out.length; i++) out[i] = (i * 31 + (i >> 8)) & 255;
  out.writeUInt32BE(out.length, 0);
  out.write(space, 16, 'latin1');
  return out;
}
