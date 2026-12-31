// node scripts/size.mjs FILE [--max-gzip N] [--max-brotli N]. Exits 1 when over.
import { readFileSync } from 'node:fs';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const [file, ...rest] = process.argv.slice(2);
const bytes = readFileSync(file);
const size = { gzip: gzipSync(bytes, { level: 9 }).length, brotli: brotliCompressSync(bytes).length };
console.log(`${file}: ${bytes.length} raw, ${size.gzip} gzip, ${size.brotli} Brotli`);
for (let i = 0; i < rest.length; i += 2) {
  const kind = rest[i].replace('--max-', ''), max = Number(rest[i + 1]);
  if (!(kind in size) || !Number.isFinite(max)) throw new Error(`Don't know ${rest[i]} ${rest[i + 1]}`);
  if (size[kind] > max) {
    console.error(`Too big: ${size[kind]} bytes after ${kind}, limit ${max}`);
    process.exitCode = 1;
  }
}
