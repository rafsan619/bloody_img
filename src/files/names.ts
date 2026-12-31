/** File names that are safe to save and to unpack on Windows, Mac and Linux. */
import type { Kind } from '../engine/types.ts';

const ENDINGS: Record<Kind, string> = { jpeg: 'jpg', png: 'png', webp: 'webp' };
/** Names that Windows keeps for devices, with any ending. */
const DEVICES = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i;
/** Marks that make the rest of a name display in another order, so "gpj.exe" can look like "exe.jpg". */
const REORDER = /[\u202a-\u202e\u2066-\u2069]/g;
/** Leaves room under the usual 255-byte limit for "-small", a number and an ending. */
const MAX_BYTES = 200;

function shorten(text: string): string {
  const encoder = new TextEncoder();
  let out = '';
  let bytes = 0;
  // By whole characters, so that none is cut in half.
  for (const c of text) {
    bytes += encoder.encode(c).length;
    if (bytes > MAX_BYTES) break;
    out += c;
  }
  return out;
}

// Windows also drops dots and spaces from the end of a name.
const trimEnd = (part: string) => part.replace(/[. ]+$/, '');

function clean(part: string): string {
  const safe = trimEnd(part.toWellFormed().replace(/[<>:"|?*\x00-\x1f\x7f-\x9f]/g, '_').replace(REORDER, '_'));
  return DEVICES.test(safe) ? '_' + safe : safe;
}

/** Splits "name.ending". A dot at the very start is part of the name. */
function splitEnding(name: string): [string, string] {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

/** The name to save a result under: same folders, "-small", and the ending of its real kind. */
export function outName(path: string, kind: Kind): string {
  // Leading slashes, drive letters and ".." must never lead out of the folder.
  const parts = path.replace(/^[a-z]:/i, '').split(/[\\/]/).filter((p) => p !== '.' && p !== '..');
  const name = clean(parts.pop() ?? '');
  const folders = parts.map((p) => trimEnd(shorten(clean(p)))).filter(Boolean);
  const stem = shorten(splitEnding(name)[0]) || 'picture';
  return [...folders, `${stem}-small.${ENDINGS[kind]}`].join('/');
}

/** Windows and Mac ignore capitals, and Mac also how an accented letter is put together. */
const key = (path: string) => path.normalize('NFC').toLowerCase().toUpperCase();

/** Adds " (2)", " (3)" and so on to repeated names. No two results can overwrite each other. */
export function uniqueNames(paths: string[]): string[] {
  const given = new Set(paths.map(key));
  const used = new Set<string>();
  const numbers = new Map<string, number>();
  return paths.map((path) => {
    let out = path;
    if (used.has(key(path))) {
      const slash = path.lastIndexOf('/') + 1;
      const [stem, ending] = splitEnding(path.slice(slash));
      let n = numbers.get(key(path)) ?? 2;
      // A numbered name must miss the names still to come, too.
      do out = `${path.slice(0, slash)}${stem} (${n++})${ending}`;
      while (used.has(key(out)) || given.has(key(out)));
      numbers.set(key(path), n);
    }
    used.add(key(out));
    return out;
  });
}
