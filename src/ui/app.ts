// The whole screen: takes files in, hands them to the engine, shows what comes back.
import type { JobEvents, Limits, Settings } from '../engine/types.ts';
import { openCompare } from './compare.ts';
import { COULD_NOT_LOAD, COULD_NOT_ZIP, failedText, spokenText, TOO_MUCH_FOR_ZIP, TOO_OLD, tooManyFiles, totalText, type Tally } from './copy.ts';
import { el } from './dom.ts';
import { fontsReady } from './fonts.ts';
import { openHowToCheck } from './how-to-check.ts';
import { collectFiles, type Incoming } from './intake.ts';
import { canRerun, createRowView, isBusy, isCurrent, isReady, wanted, type Finished, type Row, type RowView } from './list.ts';
import { saveOne, saveZip } from './save.ts';
import { createSettings } from './settings.ts';
import { arrive, rearrange, squeezeName } from './motion.ts';
import { Thumbs } from './thumbs.ts';

export { message, widthFor } from './copy.ts';
export { collectFiles } from './intake.ts';

export type Job = { id: number; file: File; settings: Settings };

export interface Engine {
  readonly phone: boolean;
  readonly limits: Limits;
  readonly maxFiles: number;
  /** Settles once pictures can run, and fails if they never will. */
  readonly ready: Promise<void>;
  add(id: number, file: File, s: Settings): void;
  cancel(id: number): void;
  /** Ends every run there is, then starts these. */
  rerunAll(jobs: Job[]): void;
  /** Nothing more is coming for now: give back what memory it can. */
  rest(): void;
  events: JobEvents | null;
}

/** How long after the last change of a setting the pictures run again. */
const SETTLE_MS = 300;

/**
 * The zip button rests at least this long. A small zip is made so fast that the
 * second half of a double click would otherwise save it again.
 */
const ZIP_REST_MS = 900;

/** A page that takes longer than this to load says so. */
const SLOW_MS = 1000;

export type App = {
  /** Says that a new version is ready, with a button that switches to it. */
  offerUpdate(reload: () => void): void;
};

/** `lock` runs once everything is loaded, before any picture is taken. It tells whether it worked. */
export function startApp(root: HTMLElement, engine: Engine, lock: () => Promise<boolean> = async () => false): App {
  const rows = new Map<number, Row & { view: RowView }>();
  const thumbs = new Thumbs(engine.limits);
  let nextId = 1;
  let settings: Settings;
  let settling: ReturnType<typeof setTimeout> | undefined;
  let announced = true;   // nothing to say until a batch starts
  let zipping = false;

  // ---- What is on the page

  const button = (text: string, onClick: () => void, className = '') => {
    const b = el('button', { type: 'button', textContent: text, className });
    b.addEventListener('click', onClick);
    return b;
  };

  const picker = el('input', {
    type: 'file', multiple: true, hidden: true,
    // Listing only these makes an iPhone hand over its HEIC photos as JPEG.
    accept: 'image/jpeg,image/png,image/webp',
  });
  const choose = button(engine.phone ? 'Choose pictures' : 'Choose', () => picker.click(), 'solid');
  const INVITE = 'Drop pictures or folders here';
  const invite = el('p', { className: 'invite', textContent: INVITE, hidden: engine.phone });
  const drop = el('section', { className: 'drop', attrs: { 'aria-label': 'Add pictures' } },
    el('div', { className: 'opening' },
      invite,
      el('p', { className: 'start' }, ...(engine.phone ? [] : ['or']), choose),
      el('p', { className: 'promise', textContent: 'You get smaller copies back. Your originals stay as they are.' })),
    picker);
  const notice = el('p', { className: 'notice', hidden: true });

  const form = createSettings(settingsChanged);
  settings = form.current();
  const side = el('aside', { className: 'side', attrs: { 'aria-label': 'Settings' } });
  const sheet = el('dialog', { className: 'sheet', attrs: { 'aria-label': 'Settings' } });
  const sheetBody = el('div', { className: 'sheet-body' }, button('Done', () => sheet.close(), 'solid'));
  sheet.append(sheetBody);
  const settingsButton = button('Settings', () => { sheet.showModal(); placeLive(); }, 'open-settings');
  // Said outright, because Safari does not focus a button that is clicked.
  sheet.addEventListener('close', () => settingsButton.focus());
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });   // a tap outside it

  const SAVE_ALL = 'Save all as zip';
  const list = el('ul', { className: 'rows', attrs: { 'aria-label': 'Your pictures' } });
  const total = el('span', { className: 'total' });
  const failed = el('span', { className: 'failed' });
  const saveAll = button(SAVE_ALL, () => void zipAll(), 'solid');
  const foot = el('footer', { className: 'foot', hidden: true },
    el('p', { className: 'sum' }, total, failed), button('Clear list', clear), saveAll);
  const live = el('p', { className: 'hush', attrs: { 'aria-live': 'polite' } });

  let locked = false;
  const howToCheck = button('How to check', () => { openHowToCheck(locked, howToCheck); placeLive(); }, 'link');
  const update = el('p', { className: 'update', hidden: true });

  const letters = [...'Bloodpix'].map((c) => el('span', { textContent: c }));
  const mark = el('span', { className: 'mark', attrs: { 'aria-hidden': 'true' } }, ...letters);
  root.classList.add('app');
  root.classList.toggle('phone', engine.phone);
  root.replaceChildren(
    el('header', { className: 'head' },
      el('h1', { attrs: { 'aria-label': 'Bloodpix' } }, mark),
      settingsButton,
      el('p', { className: 'private' }, 'Your pictures stay on this device', howToCheck)),
    update,
    el('main', { className: 'table' }, drop, notice, side, list),
    foot, sheet, live);

  // The same settings sit beside the list on wide screens, and in a sheet at
  // the bottom on narrow ones.
  const wide = matchMedia('(min-width: 720px)');
  const placeSettings = () => {
    if (sheet.open) sheet.close();
    if (wide.matches) side.append(form.form);
    else sheetBody.prepend(form.form);
  };
  wide.addEventListener('change', placeSettings);
  placeSettings();

  // The bottom line lies over the page, so whatever is focused must stop above it.
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--foot', `${foot.offsetHeight}px`);
  }).observe(foot);

  // Firefox measures rows only as they come near, and can stop a little short.
  // Only for the keyboard: under a finger the page would move away, and the click be lost.
  list.addEventListener('focusin', ({ target }) => requestAnimationFrame(() => {
    if (!(target as Element).matches(':focus-visible')) return;
    const [item, line] = [target as Element, foot].map((e) => e.getBoundingClientRect());
    if (item!.bottom > line!.top && item!.top < line!.bottom) (target as Element).scrollIntoView({ block: 'nearest' });
  }));

  // ---- Taking files in

  // Pictures can be chosen from the first moment. They wait, unread, until all is ready.
  let failure = '';   // why the page can't work, once that is known
  let loaded = false;
  const gettingReady = () => {
    invite.textContent = 'Getting ready';
    invite.hidden = false;
    say('Getting ready');
  };
  const slow = setTimeout(gettingReady, SLOW_MS);
  const ready = Promise.all([fontsReady(), engine.ready]).then(() => {
    void lock().then((yes) => { locked = yes; });
    loaded = true;
    root.classList.add('ready');
    squeezeName(mark);
    invite.textContent = INVITE;
    invite.hidden = engine.phone;
    return true;
  }, () => {
    invite.hidden = true;
    choose.disabled = true;
    failure = typeof WebAssembly === 'undefined' ? TOO_OLD : COULD_NOT_LOAD;
    tell(failure);
    return false;
  }).finally(() => clearTimeout(slow));

  picker.addEventListener('change', () => {
    const files = [...picker.files!].map((file) => ({ path: file.name, file }));
    picker.value = '';   // so choosing the same file again still counts
    void addWhenReady(files);
  });

  // The whole window takes drops: a near miss must not open the file instead.
  let inside = 0;
  const lit = (on: boolean) => { if (!on) inside = 0; root.classList.toggle('dropping', on); };
  document.addEventListener('dragenter', (e) => { if (hasFiles(e)) { inside++; lit(true); } });
  document.addEventListener('dragleave', (e) => { if (hasFiles(e) && --inside <= 0) lit(false); });
  document.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; } });
  document.addEventListener('drop', (e) => {
    if (!e.dataTransfer) return;
    e.preventDefault();
    lit(false);
    void takeFrom(e.dataTransfer);
  });
  document.addEventListener('paste', (e) => { if (e.clipboardData) void takeFrom(e.clipboardData); });

  async function takeFrom(dt: DataTransfer): Promise<void> {
    const folders = [...dt.items].some((i) => i.kind === 'file');
    const files = await collectFiles(dt);   // first: the browser empties a drop once its event is over
    if (files.length) await addWhenReady(files);
    else if (folders) tell('Nothing in there to open. Drop pictures, or a folder of pictures.');
  }

  async function addWhenReady(files: Incoming[]): Promise<void> {
    if (!loaded && !failure) gettingReady();
    if (await ready) addFiles(files);
    else tell(failure);
  }

  function addFiles(files: Incoming[]): void {
    if (!files.length) return;
    const busy = [...rows.values()].filter((r) => isBusy(r, settings)).length;
    const taken = files.slice(0, Math.max(0, engine.maxFiles - busy));
    tell(taken.length < files.length ? tooManyFiles(engine.phone, engine.maxFiles) : '');

    const added = taken.map(({ path, file }) => {
      const row: Row = { id: nextId++, path, file, settings, state: 'working', stage: null, result: null, failure: null, png: null, saveWhenDone: false };
      const view = createRowView(row, engine, { compare, save: (r) => saveOne(asFinished(r)), cancel, retry, toJpeg, toPng });
      const full = Object.assign(row, { view });
      rows.set(row.id, full);
      view.render(settings);
      thumbs.watch(view.li, file, view.img);   // the row: Safari is silent about what is inside one it skips
      return full;
    });
    if (added.length) announced = false;
    const lis = added.map((r) => r.view.li);
    rearrange(drop, () => { list.append(...lis); refresh(); });
    arrive(lis);
    for (const row of added) engine.add(row.id, row.file, row.settings);
  }

  // ---- Running

  engine.events = {
    onStage: (id, stage) => change(id, (row) => { row.stage = stage; }),
    onDone: (id, { bytes, ...rest }) => change(id, (row) => {
      row.state = 'done';
      row.result = { ...rest, blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: `image/${rest.kind}` }) };
    }),
    onFail: (id, code, detail) => change(id, (row) => {
      row.state = 'failed';
      row.result = null;
      row.failure = { code, ...(detail ? { detail } : {}) };
    }),
  };

  function change(id: number, update: (row: Row) => void): void {
    const row = rows.get(id);
    if (row?.state !== 'working') return;   // cancelled or cleared a moment ago
    update(row);
    row.view.render(settings);
    if ((row.state as Row['state']) === 'working') return;
    refresh();
    saveWaiting();
  }

  function restart(row: Row): void {
    Object.assign(row, { settings: wanted(row, settings), state: 'working', stage: null, failure: null } satisfies Partial<Row>);
    announced = false;
  }

  function compare({ file, result }: Row, opener: HTMLElement): void {
    openCompare(file, result!.blob, file.name, opener);
    placeLive();
  }

  /** Makes this one a JPEG, whatever the rest are, and saves it as soon as it is made. */
  function toJpeg(row: Row): void {
    row.png = { settings: row.settings, result: row.result! };
    row.saveWhenDone = true;
    retry(row);
  }

  function toPng(row: Row): void {
    if (!restorePng(row)) retry(row);
  }

  /** Takes back the PNG from before, or tells that it was made with other settings. */
  function restorePng(row: Row): boolean {
    const before = row.png!;
    Object.assign(row, { png: null, saveWhenDone: false } satisfies Partial<Row>);
    row.settings = before.settings;
    if (!isCurrent(row, settings)) return false;
    Object.assign(row, { state: 'done', result: before.result, failure: null } satisfies Partial<Row>);
    rows.get(row.id)!.view.render(settings);
    refresh();
    return true;
  }

  /** Saves what was asked for before it was ready. */
  function saveWaiting(): void {
    for (const row of rows.values()) {
      if (!row.saveWhenDone || !isReady(row, settings)) continue;
      row.saveWhenDone = false;
      saveOne(asFinished(row));
      row.view.showSaved();
    }
  }

  function cancel(row: Row): void {
    engine.cancel(row.id);
    if (row.png && restorePng(row)) return;
    Object.assign(row, { state: 'cancelled', result: null, failure: null } satisfies Partial<Row>);
    rows.get(row.id)!.view.render(settings);
    refresh();
  }

  function retry(row: Row): void {
    restart(row);
    rows.get(row.id)!.view.render(settings);
    refresh();
    engine.add(row.id, row.file, row.settings);
  }

  function settingsChanged(next: Settings): void {
    // A format for all of them replaces the one chosen for a single row.
    if (next.format !== settings.format) for (const row of rows.values()) Object.assign(row, { png: null, saveWhenDone: false } satisfies Partial<Row>);
    settings = next;
    // Rows stop counting as finished at once, long before they run again.
    for (const row of rows.values()) row.view.render(settings);
    refresh();
    clearTimeout(settling);
    settling = setTimeout(rerun, SETTLE_MS);
  }

  function rerun(): void {
    const again = [...rows.values()].filter(canRerun);
    if (again.every((row) => isCurrent(row, settings))) return saveWaiting();
    for (const row of again) { restart(row); row.view.render(settings); }
    refresh();
    engine.rerunAll(again.map(({ id, file, settings }) => ({ id, file, settings })));
  }

  function clear(): void {
    for (const row of rows.values()) if (row.state === 'working') engine.cancel(row.id);
    rows.clear();
    thumbs.clear();
    announced = true;
    engine.rest();
    tell('');
    rearrange(drop, () => { list.replaceChildren(); refresh(); });
    choose.focus();
  }

  // ---- The line at the bottom

  const asFinished = ({ path, result }: Row): Finished => ({ path, result: result! });
  const finished = () => [...rows.values()].filter((r) => isReady(r, settings)).map(asFinished);

  async function zipAll(): Promise<void> {
    zipping = true;
    tell('');
    refresh();
    const rest = new Promise((done) => setTimeout(done, ZIP_REST_MS));
    try {
      await saveZip(finished());
      saveAll.textContent = 'Saved';
      await rest;
    } catch (error) {
      tell(error instanceof RangeError ? TOO_MUCH_FOR_ZIP : COULD_NOT_ZIP);
    }
    saveAll.textContent = SAVE_ALL;
    zipping = false;
    refresh();
  }

  function refresh(): void {
    const tally: Tally = { done: 0, failed: 0, before: 0, after: 0 };
    let busy = 0;
    for (const row of rows.values()) {
      if (isBusy(row, settings)) busy++;
      else if (row.state === 'failed') tally.failed++;
      else if (row.result) {
        tally.done++;
        tally.before += row.file.size;
        tally.after += row.result.blob.size;
      }
    }
    root.classList.toggle('has-rows', rows.size > 0);
    // With a list on the page, only the bottom line is sure to be in view.
    if (rows.size) foot.prepend(notice);
    else drop.after(notice);
    foot.hidden = rows.size === 0;
    foot.style.setProperty('--done', String(rows.size ? 1 - busy / rows.size : 0));
    foot.classList.toggle('busy', busy > 0);
    total.textContent = busy ? `${rows.size - busy} of ${rows.size} finished` : totalText(tally);
    failed.textContent = busy ? '' : failedText(tally.failed);
    saveAll.disabled = busy > 0 || tally.done === 0 || zipping;
    if (!busy && !announced) {
      announced = true;
      say(spokenText(tally));
      if (tally.done) squeezeName(mark);
    }
  }

  /** Shows a message, or takes it away. `refresh` decides where it sits. */
  function tell(text: string): void {
    notice.textContent = text;
    notice.hidden = !text;
    if (text) say(text);
  }

  /** Speaks. A new element each time, so the same words twice are said twice. */
  function say(text: string): void { live.replaceChildren(el('span', { textContent: text })); }

  /**
   * An open dialog shuts everything outside it off from screen readers, so the
   * one place they listen to moves inside, and back out when it closes.
   */
  function placeLive(): void {
    const home = document.querySelector('dialog[open]') ?? root;
    if (live.parentElement === home) return;
    live.replaceChildren();   // old news is not repeated
    home.append(live);
  }
  // Caught on the way down, before a closing dialog takes itself off the page.
  document.addEventListener('close', placeLive, true);

  return {
    offerUpdate(reload) {
      update.replaceChildren('New version ready.', button('Reload', reload));
      update.hidden = false;
      say('New version ready.');
    },
  };
}

const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
