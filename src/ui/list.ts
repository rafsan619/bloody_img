// One row per file: what it shows in each state.
import type { FailCode, FailDetail, Kind, Limits, Note, Settings, Stage } from '../engine/types.ts';
import { formatSize, message, NOW_JPEG, noteText, notesFor, savedText, STAGES, WHY_HEIC, widthFor } from './copy.ts';
import { el } from './dom.ts';
import { sameSettings } from './settings.ts';

/** A finished picture. A Blob, because the browser can keep those outside the page's memory. */
export type Done = { blob: Blob; kind: Kind; width: number; height: number; notes: Note[] };

export type Finished = { path: string; result: Done };

type Made = { settings: Settings; result: Done };

export type Row = {
  readonly id: number;
  readonly path: string;
  readonly file: File;
  png: Made | null;            // set while this one is a JPEG by its own button: what it was before
  saveWhenDone: boolean;
  settings: Settings;          // what the current run or result was asked for
  state: 'working' | 'done' | 'failed' | 'cancelled';
  stage: Stage | null;         // null while waiting for its turn
  result: Done | null;         // kept while running again, so the old size stays up
  failure: { code: FailCode; detail?: FailDetail } | null;
};

export type RowActions = Record<'compare' | 'save' | 'cancel' | 'retry' | 'toJpeg' | 'toPng', (row: Row, button: HTMLElement) => void>;

export type RowView = { readonly li: HTMLLIElement; readonly mount: HTMLElement; readonly img: HTMLImageElement; render(settings: Settings): void; showSaved(): void };

// Trying these again can work. The rest would fail the same way every time.
const WORTH_RETRYING = new Set<FailCode>(['crashed', 'timed-out', 'out-of-memory']);
// And these can be put right by other settings.
const SETTINGS_MATTER = new Set<FailCode>([...WORTH_RETRYING, 'webp-too-long', 'jpeg-too-long']);

/** Whether new settings should run this row again. */
export const canRerun = (row: Row) =>
  row.state === 'working' || row.state === 'done' || (row.state === 'failed' && SETTINGS_MATTER.has(row.failure!.code));

/** What a row should be made with: the settings on screen, unless it was made a JPEG by itself. */
export const wanted = (row: Row, settings: Settings): Settings => (row.png ? { ...settings, format: 'jpeg' } : settings);

export const isCurrent = (row: Row, settings: Settings) => sameSettings(row.settings, wanted(row, settings));

/** Finished, and with the settings now on screen. */
export const isReady = (row: Row, settings: Settings) => row.state === 'done' && isCurrent(row, settings);

/** Still running, or about to run again because a setting has just changed. */
export const isBusy = (row: Row, settings: Settings) =>
  row.state === 'working' || (canRerun(row) && !isCurrent(row, settings));

const isPhoto = (n: Note) => n === 'looks-like-photo' || n === 'looks-like-clear-photo';

const keptWhole = (notes: Note[]) => notes.includes('kept') || notes.includes('animated-kept');

let count = 0;

export function createRowView(row: Row, device: { phone: boolean; limits: Limits }, actions: RowActions): RowView {
  const { path, file } = row;
  const slash = path.lastIndexOf('/') + 1;
  const name = path.slice(slash);

  const img = el('img', { alt: '', hidden: true });
  const mount = el('div', { className: 'mount' }, img);
  // A slide holding an upright picture is turned on its side.
  img.addEventListener('load', () => mount.classList.toggle('upright', img.naturalHeight > img.naturalWidth));

  const before = el('span', { className: 'before', textContent: formatSize(file.size) });
  const after = el('span', { className: 'after' });
  const saved = el('span', { className: 'saved' });
  const sizes = el('p', { className: 'sizes' }, before, after, saved);
  const status = el('p', { className: 'status' });
  const why = el('p', { className: 'why', id: `why-${++count}`, textContent: WHY_HEIC, hidden: true });

  const button = (text: string, onClick: (b: HTMLElement, e: MouseEvent) => void) => {
    const b = el('button', { type: 'button', textContent: text, attrs: { 'aria-label': `${text} ${path}` } });
    b.addEventListener('click', (e) => onClick(b, e));
    return b;
  };
  let saidSaved: ReturnType<typeof setTimeout> | undefined;
  const compare = button('Compare', (b) => actions.compare(row, b));
  const save = button('Save', (b) => { actions.save(row, b); showSaved(); });
  const nameSave = (text: string) => { save.textContent = text; save.setAttribute('aria-label', `${text} ${path}`); };
  const showSaved = () => {
    nameSave('Saved');
    clearTimeout(saidSaved);
    saidSaved = setTimeout(nameSave, 1600, 'Save');
  };
  // Not by the second half of a double click that started the run.
  const cancel = button('Cancel', (b, e) => { if (e.detail < 2) actions.cancel(row, b); });
  const retry = button('Try again', (b) => actions.retry(row, b));
  const toJpeg = button('Save as JPEG', (b) => actions.toJpeg(row, b));
  const toPng = button('Back to PNG', (b) => actions.toPng(row, b));
  const ask = button('Why', () => {
    why.hidden = !why.hidden;
    ask.setAttribute('aria-expanded', String(!why.hidden));
  });
  ask.setAttribute('aria-expanded', 'false');
  ask.setAttribute('aria-controls', why.id);
  const beside = [compare, save, cancel, retry, ask];
  const buttons = [...beside, toJpeg, toPng];

  const li = el('li', { className: 'row' },
    mount,
    el('p', { className: 'name', title: path }, ...(slash ? [el('span', { className: 'folder', textContent: path.slice(0, slash) })] : []), name),
    el('div', { className: 'figures' }, sizes, el('div', { className: 'advice' }, status, toJpeg, toPng)), why,
    el('div', { className: 'actions' }, ...beside));

  function render(settings: Settings): void {
    const focused = buttons.find((b) => b === document.activeElement);
    const { state, result, failure } = row;
    const busy = isBusy(row, settings);
    const notes = result ? notesFor(result.notes, file.size, result.blob.size) : [];
    const kept = keptWhole(notes);

    sizes.hidden = state === 'failed' && !busy;
    const now = result && !kept ? result.blob.size : null;
    after.hidden = now === null;
    if (now !== null) {
      after.textContent = formatSize(now);
      after.style.setProperty('--width', `${widthFor(file.size, now)}%`);
      saved.textContent = savedText(file.size, now);
    }
    saved.hidden = now === null || busy || !saved.textContent;   // while busy, the stage takes its place

    let text = '';
    let warn = false;
    if (busy) text = STAGES[(state === 'working' && row.stage) || 'waiting'];
    else if (state === 'cancelled') text = 'Cancelled.';
    else if (failure) { text = message(failure.code, failure.detail, device); warn = true; }
    else {
      text = [row.png ? NOW_JPEG : '', ...notes.map((n) => noteText(n, file.size, result!.blob.size))].filter(Boolean).join(' ');
      warn = notes.some((n) => isPhoto(n) || n === 'bigger-than-original');
    }
    status.textContent = text;
    status.hidden = !text;
    status.classList.toggle('warn', warn);

    li.classList.toggle('running', state === 'working' && row.stage !== null);
    save.hidden = busy || state !== 'done';
    compare.hidden = save.hidden || kept;   // a kept picture has no "after"
    cancel.hidden = !busy;
    retry.hidden = busy || !(state === 'cancelled' || (failure && WORTH_RETRYING.has(failure.code)));
    ask.hidden = busy || failure?.code !== 'heic';
    toJpeg.hidden = save.hidden || !notes.some(isPhoto);
    toPng.hidden = busy || !row.png;

    // The button someone was on may have just gone: move them to the next one,
    // or to the row itself when it has none left.
    if (focused?.hidden) {
      const next = buttons.find((b) => !b.hidden) ?? li;
      if (next === li) li.tabIndex = -1;
      next.focus();
    }
  }

  return { li, mount, img, render, showSaved };
}
