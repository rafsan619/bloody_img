// Downloads: one picture as it is, or all of them in one zip.
import { outName, uniqueNames } from '../files/names.ts';
import { makeZip } from '../files/zip.ts';
import type { Finished } from './list.ts';

const ZIP_NAME = 'squeezed-pictures.zip';
/** Browsers don't say when they have finished with an address, so it is kept for a while. */
const KEEP_MS = 60_000;

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);   // some browsers ignore a link that isn't on the page
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), KEEP_MS);
}

export function saveOne({ path, result }: Finished): void {
  const name = outName(path, result.kind);
  // Firefox opens WebP files where it was asked to save them, unless it can't tell what they are.
  const blob = result.kind === 'webp' ? new Blob([result.blob], { type: 'application/octet-stream' }) : result.blob;
  download(blob, name.slice(name.lastIndexOf('/') + 1));
}

/** Throws a RangeError when it is too much for one zip. */
export async function saveZip(items: Finished[]): Promise<void> {
  const names = uniqueNames(items.map(({ path, result }) => outName(path, result.kind)));
  download(await makeZip(items.map(({ result }, i) => ({ path: names[i]!, blob: result.blob }))), ZIP_NAME);
}
