/** Run by leaks.test.ts in a process of its own, with a small heap. */
import { addMeta, readMeta, stripPrivate } from '../../src/files/meta.ts';
import type { Kind } from '../../src/engine/types.ts';
import { inJpeg, inPng, jpeg, latin, png, pngChunk, riff, riffChunk, segment, webp, webpChunks } from './fixtures.ts';

const shape = process.argv[2]!;
const fill = (unit: Buffer) => Buffer.alloc(Math.floor(40e6 / unit.length) * unit.length, unit);
const image = async () => webpChunks(await webp()).map((c) => riffChunk(c.type, c.data));

const shapes: Record<string, [Kind, () => Promise<Buffer>]> = {
  'jpeg-comments': ['jpeg', async () => inJpeg(await jpeg(), fill(segment(0xfe, Buffer.alloc(0))))],
  // Every other block is kept, so kept ranges can't be merged.
  'jpeg-alternating': ['jpeg', async () => inJpeg(await jpeg(), fill(Buffer.concat([segment(0xfe, Buffer.alloc(0)), segment(0xdb, Buffer.alloc(0))])))],
  'jpeg-profile-parts': ['jpeg', async () => inJpeg(await jpeg(), fill(segment(0xe2, latin('ICC_PROFILE\0\x01\x01'))))],
  'png-chunks': ['png', async () => inPng(await png(), fill(pngChunk('tEXt', Buffer.alloc(0))))],
  'webp-chunks': ['webp', async () => riff(...(await image()), fill(riffChunk('XMP ', Buffer.alloc(0))))],
  'webp-frames': ['webp', async () => riff(riffChunk('VP8X', Buffer.from([2, 0, 0, 0, 63, 0, 0, 47, 0, 0])), fill(riffChunk('ANMF', Buffer.alloc(16))))],
};

const [kind, make] = shapes[shape]!;
const file = await make();
const started = performance.now();
stripPrivate(file, kind);
await readMeta(file, kind);
await addMeta(file, kind, { icc: new Uint8Array(200), orientation: 6 });
console.log(JSON.stringify({ ms: Math.round(performance.now() - started), peakMB: Math.round(process.resourceUsage().maxRSS / 1024) }));
