// Writes the list of built files, and a version made from what is in them, into
// dist/sw.js. Vite's file names change with every build, so this can't be done by hand.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Settings for the host, the worker itself, and pages that only tests use. */
const SKIP = /^(_headers|sw\.js|test\/)/;

export function writeServiceWorker(dist) {
  const files = readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(join(dist).length + 1).replaceAll('\\', '/'))
    .filter((f) => !SKIP.test(f))
    .sort();
  const path = join(dist, 'sw.js');
  const sw = readFileSync(path, 'utf8');
  const hash = createHash('sha256').update(sw);
  for (const f of files) hash.update(f).update(readFileSync(join(dist, f)));
  const list = files.map((f) => (f === 'index.html' ? './' : f));
  const filled = sw
    .replace("const VERSION = '';", `const VERSION = '${hash.digest('hex').slice(0, 16)}';`)
    .replace('const FILES = [];', `const FILES = ${JSON.stringify(list)};`);
  if (filled.includes("VERSION = ''") || filled.includes('FILES = []')) throw new Error('sw.js has no place for its files');
  writeFileSync(path, filled);
}
