// Writes the list of built files, and a version made from what is in them, into
// dist/sw.js. Vite's file names change with every build, so this can't be done by hand.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Settings for the host, the worker itself, and files that are not part of the app. */
const SKIP = /^(_headers|404\.html|social\.png|sw\.js|test\/)/;

export function writeServiceWorker(dist) {
  const files = readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(join(dist).length + 1).replaceAll('\\', '/'))
    .filter((f) => !SKIP.test(f))
    .sort();
  const path = join(dist, 'sw.js');
  const sw = readFileSync(path, 'utf8');
  const hash = createHash('sha256').update(sw);
  const list = {};
  for (const f of files) {
    const bytes = readFileSync(join(dist, f));
    hash.update(f).update(bytes);
    list[f === 'index.html' ? './' : f] = `sha256-${createHash('sha256').update(bytes).digest('base64')}`;
  }
  const filled = sw
    .replace("const VERSION = '';", `const VERSION = '${hash.digest('hex').slice(0, 16)}';`)
    .replace('const FILES = {};', `const FILES = ${JSON.stringify(list)};`);
  if (filled.includes("VERSION = ''") || filled.includes('FILES = {}')) throw new Error('sw.js has no place for its files');
  writeFileSync(path, filled);
}
