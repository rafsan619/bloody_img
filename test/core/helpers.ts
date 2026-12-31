import { readFile } from 'node:fs/promises';
import { crc32, deflateSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { Codec } from '../../src/core/codec.ts';

let compiled: Promise<WebAssembly.Module> | undefined;
export async function newCodec(): Promise<Codec> {
  compiled ??= readFile(process.env.CORE_WASM ?? 'build/core.wasm').then((b) => WebAssembly.compile(b));
  return Codec.create(await compiled);
}

export function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** An RGBA PNG built by hand, so its size and chunks can be anything. */
export function rawPng(w: number, h: number, rgba: Uint8Array | null, idatParts = 1): Buffer {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc(rgba ? h * (w * 4 + 1) : 16);
  if (rgba) for (let y = 0; y < h; y++) rows.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  const z = deflateSync(rows, { level: 0 });
  const step = Math.ceil(z.length / idatParts);
  const idats: Buffer[] = [];
  for (let at = 0; at < z.length; at += step) idats.push(chunk('IDAT', z.subarray(at, at + step)));
  return Buffer.concat([SIGNATURE, chunk('IHDR', head), ...idats, chunk('IEND', new Uint8Array())]);
}

/** Every alpha value, over colours that change in both directions. */
export function alphaPicture(w: number, h: number): Uint8Array {
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    px.set([(x * 4) & 255, (y * 5) & 255, (x * y) & 255, i & 255], i * 4);
  }
  return px;
}

export function toPng(w: number, h: number, rgba: Uint8Array): Buffer {
  const png = new PNG({ width: w, height: h });
  png.data.set(rgba);
  return PNG.sync.write(png);
}
