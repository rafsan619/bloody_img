import type { Kind } from '../engine/types.ts';
import { startsWith, u32be } from './bytes.ts';

const HEIC = ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs'];
const AVIF = ['avif', 'avis'];

/** The real type of a file, from its first 32 bytes. Its name plays no part. */
export function sniff(head: Uint8Array): Kind | 'heic' | 'avif' | 'unknown' {
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if (startsWith(head, '\x89PNG\r\n\x1a\n')) return 'png';
  if (startsWith(head, 'RIFF') && startsWith(head, 'WEBP', 8)) return 'webp';
  if (head.length < 12 || !startsWith(head, 'ftyp', 4)) return 'unknown';

  const brand = (at: number) => String.fromCharCode(...head.subarray(at, at + 4));
  const major = brand(8);
  if (AVIF.includes(major)) return 'avif';
  if (HEIC.includes(major)) return 'heic';
  if (major !== 'mif1' && major !== 'msf1') return 'unknown';
  // A general HEIF file: the compatible brands say which codec is inside.
  const end = Math.min(u32be(head, 0), head.length);
  const others: string[] = [];
  for (let at = 16; at + 4 <= end; at += 4) others.push(brand(at));
  if (others.some((b) => AVIF.includes(b))) return 'avif';
  if (others.some((b) => HEIC.includes(b))) return 'heic';
  return 'unknown';
}
