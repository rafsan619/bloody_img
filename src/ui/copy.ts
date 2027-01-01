// Every sentence the screen can say, and how sizes are written. No page access
// here, so it can be tested on its own.
import type { FailCode, FailDetail, Limits, Note, Stage } from '../engine/types.ts';

type Device = { phone: boolean; limits: Limits };

export const STAGES: Record<Stage | 'waiting', string> = {
  waiting: 'Waiting',
  reading: 'Reading',
  opening: 'Opening',
  resizing: 'Resizing',
  saving: 'Saving',
};

export const NOW_JPEG = 'Changed to JPEG.';

export const WHY_HEIC = 'Of the main browsers, only Safari can open HEIC, and reading a picture that way can change its colours slightly. So Bloodpix leaves it alone.';

const oneDecimal = (n: number) => n.toFixed(1).replace(/\.0$/, '');

/** 1 KB is 1,000 bytes, as in the limits people see. */
export function formatSize(bytes: number): string {
  if (bytes < 1000) return bytes === 1 ? '1 byte' : `${bytes} bytes`;
  if (bytes < 9_950) return `${oneDecimal(bytes / 1e3)} KB`;
  if (bytes < 999_500) return `${Math.round(bytes / 1e3)} KB`;
  if (bytes < 999_950_000) return `${oneDecimal(bytes / 1e6)} MB`;
  return `${oneDecimal(bytes / 1e9)} GB`;
}

/** Font width for a new size: 150 for no saving, down to 50 as it nears zero. */
export function widthFor(before: number, after: number): number {
  if (before <= 0) return 150;
  return Math.min(150, Math.max(50, 150 - (100 * (before - after)) / before));
}

/** "74%", never rounded to a 0% or 100% that isn't true. */
function percent(share: number): string {
  const n = Math.round(share * 100);
  return n < 1 ? 'Under 1%' : `${n}%`;
}

/** The saving beside the sizes. Empty when the file grew: the note says that. */
export function savedText(before: number, after: number): string {
  if (after > before) return '';
  if (after === before) return 'Same size';
  return `${percent(Math.min(0.99, (before - after) / before))} less`;
}

export function noteText(note: Note, before: number, after: number): string {
  switch (note) {
    case 'kept': return 'Already small. Kept yours.';
    case 'animated-kept': return "Moving pictures aren't supported yet. Kept yours.";
    case 'looks-like-photo': return 'This looks like a photo. JPEG would be much smaller.';
    case 'looks-like-clear-photo': return 'This looks like a photo. JPEG would be much smaller, but its clear parts would turn white.';
    case 'bigger-than-original': return `${percent((after - before) / before)} larger than the original.`;
  }
}

/** The notes to show for a result. A file that grew always says so. */
export function notesFor(notes: Note[], before: number, after: number): Note[] {
  const grew = after > before && !notes.includes('bigger-than-original');
  return grew ? [...notes, 'bigger-than-original'] : notes;
}

export function message(code: FailCode, detail: FailDetail | undefined, { phone, limits }: Device): string {
  switch (code) {
    case 'heic': return "Can't open HEIC yet. Export it as JPEG first.";
    case 'avif': return "Can't open AVIF yet. Try JPEG, PNG or WebP.";
    case 'unsupported': return 'Not a picture we can open. Try JPEG, PNG or WebP.';
    case 'damaged': return "This file is damaged and can't be opened.";
    case 'too-many-pixels': {
      const size = tooLarge(detail?.megapixels, limits.maxPixels / 1e6);
      return phone
        ? `Too large for this phone (${size}). Try it on a computer.`
        : `Too large (${size}). Make it smaller in another app first.`;
    }
    case 'too-many-bytes': return `This file is over ${formatSize(limits.maxBytes)}, the limit here.`;
    case 'unreadable': return 'This file was moved or changed. Add it again.';
    case 'webp-too-long': return 'WebP allows 16,383 pixels per side. Choose PNG, or a smaller longest side.';
    case 'jpeg-too-long': return 'JPEG allows 65,535 pixels per side. Choose PNG, or a smaller longest side.';
    case 'out-of-memory': return 'Not enough memory. Close other tabs, then try again.';
    case 'crashed':
    case 'timed-out': return "Couldn't finish this one. Try it again on its own.";
  }
}

function tooLarge(megapixels: number | undefined, limit: number): string {
  if (megapixels === undefined) return `limit ${limit} megapixels`;
  const whole = Math.round(megapixels);
  // "48 megapixels, limit 48" would make no sense, so show the part above it.
  const shown = whole > limit ? whole : Math.ceil(megapixels * 10) / 10;
  return `${shown} megapixels, limit ${limit}`;
}

export function tooManyFiles(phone: boolean, max: number): string {
  return `${max} at a time${phone ? ' on phones' : ''}. Drop the rest when these are done.`;
}

export const COULD_NOT_LOAD = "Bloodpix couldn't load. Check your connection, then reload the page.";
export const TOO_OLD = 'This browser is too old for Bloodpix. Update it, or try another one.';
export const TOO_MUCH_FOR_ZIP = 'Too much for one zip. Save the pictures one by one.';
export const COULD_NOT_ZIP = "Couldn't make the zip. Close other tabs, then try again.";

export type Tally = { done: number; failed: number; before: number; after: number };

const pictures = (n: number) => `${n} ${n === 1 ? 'picture' : 'pictures'}`;

function change({ before, after }: Tally): string {
  if (after === before) return '';
  return after < before ? `, ${formatSize(before - after)} smaller` : `, ${formatSize(after - before)} larger`;
}

/** The line at the bottom once everything has finished. */
export const totalText = (t: Tally) => (t.done ? `${pictures(t.done)}${change(t)}` : 'No smaller pictures yet');

export const failedText = (n: number) => (n ? `${n} couldn't be done` : '');

/** What a screen reader hears, once per batch. */
export function spokenText(t: Tally): string {
  return [t.done && `${pictures(t.done)} done${change(t)}`, failedText(t.failed)].filter(Boolean).join('. ');
}
