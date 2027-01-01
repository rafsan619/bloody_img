// The finished site with the real compressor, from drop to download.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { devices, expect, test, type Download, type Page } from '@playwright/test';
import sharp from 'sharp';
import { Codec } from '../../src/core/codec.ts';
import { runJob } from '../../src/engine/job.ts';

const corpus = (name: string) => readFileSync(`test/corpus/${name}`);
const LIMITS = { maxPixels: 48e6, maxBytes: 150e6 };
type Drop = { name: string; from?: string; text?: string };

async function open(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.app.ready')).toBeVisible();
}

async function drop(page: Page, files: Drop[]): Promise<void> {
  const data = await page.evaluateHandle((files) => {
    const dt = new DataTransfer();
    for (const f of files) {
      const bytes = f.base64 === null ? f.text! : Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0));
      dt.items.add(new File([bytes], f.name));
    }
    return dt;
  }, files.map((f) => ({ name: f.name, text: f.text ?? '', base64: f.from ? corpus(f.from).toString('base64') : null })));
  await page.dispatchEvent('.drop', 'drop', { dataTransfer: data });
}

const row = (page: Page, name: string) => page.getByRole('listitem').filter({ hasText: name });
const saveAll = (page: Page) => page.getByRole('button', { name: 'Save all as zip' });

/** Waits for every picture. GitHub's Macs can be very slow, so if one never ends, this says what it was doing. */
async function allDone(page: Page): Promise<void> {
  const start = Date.now();
  await expect(saveAll(page)).toBeEnabled({ timeout: 15_000 }).catch(async () => {
    const rows = await page.getByRole('listitem').allInnerTexts().catch((e) => [String(e)]);
    throw new Error(`Not done after ${Date.now() - start} ms: ${rows.map((r) => r.replace(/\s+/g, ' ')).join(' | ') || 'no rows'}`);
  });
}

async function saved(page: Page, click: () => Promise<void>): Promise<{ name: string; bytes: Buffer }> {
  const [download] = await Promise.all([page.waitForEvent('download'), click()]) as [Download, void];
  return { name: download.suggestedFilename(), bytes: readFileSync((await download.path())!) };
}

/** A small reader of its own, so our zip is not judged by our own code. */
function unzip(b: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const end = b.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  let at = b.readUInt32LE(end + 16);
  for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
    const [method, size, nameLength, local] = [b.readUInt16LE(at + 10), b.readUInt32LE(at + 20), b.readUInt16LE(at + 28), b.readUInt32LE(at + 42)];
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const data = b.subarray(start, start + size);
    out.set(b.toString('utf8', at + 46, at + 46 + nameLength), method ? inflateRawSync(data) : data);
    at += 46 + nameLength + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return out;
}

test.use({ contextOptions: { reducedMotion: 'no-preference' } });

let codec: Codec;
test.beforeAll(async () => { codec = await Codec.create(await WebAssembly.compile(readFileSync('build/release.wasm'))); });
const expected = async (from: string, quality: number, format: 'same' | 'webp' | 'jpeg' = 'same') =>
  Buffer.from((await runJob(codec, corpus(from), { format, quality, maxEdge: null }, LIMITS, () => {})).bytes);

const problems = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const seen: string[] = [];
  problems.set(page, seen);
  page.on('pageerror', (e) => seen.push(String(e)));
});
test.afterEach(({ page }) => { expect(problems.get(page)).toEqual([]); });

test('a photo, a screenshot and a text file', async ({ page }) => {
  await open(page);
  await drop(page, [{ name: 'goose.jpg', from: 'photo-goose.jpg' }, { name: 'dark page.png', from: 'screen-dark.png' }, { name: 'notes.txt', text: 'hello' }]);
  await allDone(page);
  await expect(row(page, 'notes.txt')).toContainText('Not a picture we can open. Try JPEG, PNG or WebP.');
  await expect(row(page, 'dark page.png')).toContainText('90% less');

  const one = await saved(page, () => page.getByRole('button', { name: 'Save goose.jpg' }).click());
  expect(one.name).toBe('goose-small.jpg');
  expect(one.bytes.equals(await expected('photo-goose.jpg', 80))).toBe(true);
  const meta = await sharp(one.bytes).metadata();
  expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 1920, 1277]);

  const all = await saved(page, () => saveAll(page).click());
  expect(all.name).toBe('bloodpix-pictures.zip');
  const files = unzip(all.bytes);
  expect([...files.keys()]).toEqual(['goose-small.jpg', 'dark page-small.png']);
  expect(files.get('dark page-small.png')!.equals(await expected('screen-dark.png', 80))).toBe(true);
});

test('files with the same name all end up in the zip', async ({ page, browserName }, info) => {
  await open(page);
  if (browserName === 'chromium') {
    // Real folders: only Chromium lets a test drag them.
    const dirs = ['a', 'b'].map((d) => info.outputPath(d));
    dirs.forEach((d, i) => { mkdirSync(d, { recursive: true }); writeFileSync(`${d}/same.png`, corpus(i ? 'screen-form.png' : 'screen-chart.png')); });
    const box = (await page.locator('.drop').boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const at = { x: box.x + 40, y: box.y + 40, data: { items: [], files: dirs, dragOperationsMask: 1 } };
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', { type, ...at });
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await allDone(page);
    expect([...unzip((await saved(page, () => saveAll(page).click())).bytes).keys()]).toEqual(['a/same-small.png', 'b/same-small.png']);
    expect((await saved(page, () => page.getByRole('button', { name: 'Save a/same.png' }).click())).name).toBe('same-small.png');
    await page.getByRole('button', { name: 'Clear list' }).click();
  }
  await drop(page, [{ name: 'IMG.png', from: 'screen-chart.png' }, { name: 'img.png', from: 'screen-form.png' }]);
  await allDone(page);
  const files = unzip((await saved(page, () => saveAll(page).click())).bytes);
  expect([...files.keys()]).toEqual(['IMG-small.png', 'img-small (2).png']);
  expect(files.get('img-small (2).png')!.equals(await expected('screen-form.png', 80))).toBe(true);
});

test('changing the quality halfway leaves no old result behind', async ({ page }) => {
  await open(page);
  const names = ['article', 'chart', 'code', 'dark', 'form', 'icons', 'map', 'photo-page', 'settings', 'table'];
  await drop(page, names.map((n) => ({ name: `${n}.png`, from: `screen-${n}.png` })));
  await expect(page.locator('.total')).toHaveText(/^[1-9] of 10 finished$/);
  await page.getByLabel('Quality').fill('40');
  await expect(saveAll(page)).toBeDisabled();
  await expect(saveAll(page)).toBeEnabled({ timeout: 20_000 });
  const files = unzip((await saved(page, () => saveAll(page).click())).bytes);
  expect(files.size).toBe(10);
  for (const n of names) expect(files.get(`${n}-small.png`)!.equals(await expected(`screen-${n}.png`, 40)), n).toBe(true);
});

test('changing the format changes the files', async ({ page, browserName }) => {
  await open(page);
  await drop(page, [{ name: 'chart.png', from: 'screen-chart.png' }]);
  await allDone(page);
  await page.getByLabel('Format').selectOption('webp');
  await expect(saveAll(page)).toBeDisabled();
  await allDone(page);
  const webp = await expected('screen-chart.png', 80, 'webp');
  expect(unzip((await saved(page, () => saveAll(page).click())).bytes).get('chart-small.webp')!.equals(webp)).toBe(true);
  // The test tool's Firefox never reports a WebP on its own as saved. On the release checklist.
  if (browserName === 'firefox') return;
  const { name, bytes } = await saved(page, () => page.getByRole('button', { name: 'Save chart.png' }).click());
  expect(name).toBe('chart-small.webp');
  expect(bytes.equals(webp)).toBe(true);
});

test('a photo saved as PNG becomes a JPEG in one click, in the zip too', async ({ page }) => {
  await open(page);
  await drop(page, [{ name: 'flowers.png', from: 'unseen-photo-text.png' }, { name: 'chart.png', from: 'screen-chart.png' }]);
  await allDone(page);
  const jpeg = await expected('unseen-photo-text.png', 80, 'jpeg');
  const one = await saved(page, () => page.getByRole('button', { name: 'Save as JPEG flowers.png' }).click());
  expect(one.name).toBe('flowers-small.jpg');
  expect(one.bytes.equals(jpeg)).toBe(true);
  const files = unzip((await saved(page, () => saveAll(page).click())).bytes);
  expect([...files.keys()]).toEqual(['flowers-small.jpg', 'chart-small.png']);
  expect(files.get('flowers-small.jpg')!.equals(jpeg)).toBe(true);
});

test('a crash loses one picture, and trying it again works', async ({ page }) => {
  // Stands between the page and its workers: the first time it sees this file, that worker dies.
  await page.addInitScript(() => {
    const Real = window.Worker;
    let crashed = false;
    window.Worker = class extends Real {
      override postMessage(m: { t: string; file?: File }, ...rest: never[]) {
        if (m.t === 'job' && m.file!.name === 'crash.png' && !crashed) {
          crashed = true;
          setTimeout(() => this.dispatchEvent(new ErrorEvent('error', { message: 'crashed on purpose' })));
        } else super.postMessage(m, ...rest);
      }
    } as typeof Worker;
  });
  await open(page);
  await drop(page, [{ name: 'a.png', from: 'screen-chart.png' }, { name: 'crash.png', from: 'screen-form.png' }, { name: 'b.png', from: 'screen-map.png' }]);
  await expect(row(page, 'crash.png')).toContainText("Couldn't finish this one. Try it again on its own.");
  for (const n of ['a.png', 'b.png']) await expect(row(page, n)).toContainText('% less');
  await page.getByRole('button', { name: 'Try again crash.png' }).click();
  await expect(row(page, 'crash.png')).toContainText('% less');
});

test('a file moved after it was added says what to do', async ({ page }, info) => {
  const path = info.outputPath('moved.png');
  writeFileSync(path, corpus('screen-chart.png'));
  await open(page);
  await page.locator('input[type=file]').setInputFiles(path);
  await expect(row(page, 'moved.png')).toContainText('% less');
  rmSync(path);
  await page.getByLabel('Quality').fill('50');
  await expect(row(page, 'moved.png')).toContainText('This file was moved or changed. Add it again.');
  await expect(page.getByRole('button', { name: 'Try again moved.png' })).toBeHidden();
});

test.describe('when a zip goes wrong', () => {
  const forty = Array.from({ length: 40 }, (_, i) => ({ name: `${i}.png`, from: 'odd-1x1.png' }));
  const isResult = "this.type.startsWith('image/') && !(this instanceof File)";

  test('too much for one zip', async ({ page }) => {
    await page.addInitScript(`{
      const real = Object.getOwnPropertyDescriptor(Blob.prototype, 'size').get;
      Object.defineProperty(Blob.prototype, 'size', { get() { return ${isResult} ? 3e8 : real.call(this); } });
    }`);
    await open(page);
    await drop(page, forty);
    await expect(saveAll(page)).toBeEnabled({ timeout: 15_000 });
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await saveAll(page).click();
    await expect(page.locator('.notice')).toHaveText('Too much for one zip. Save the pictures one by one.');
    await expect(page.locator('.notice')).toBeInViewport();
  });

  test('a failure is shown where people are looking, and goes away once it works', async ({ page }) => {
    await page.addInitScript(`{
      const real = Blob.prototype.arrayBuffer;
      window.failing = true;
      Blob.prototype.arrayBuffer = function () { return window.failing && ${isResult} ? Promise.reject(new Error('no room')) : real.call(this); };
    }`);
    await open(page);
    await drop(page, forty);
    await expect(saveAll(page)).toBeEnabled({ timeout: 15_000 });
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await saveAll(page).click();
    await expect(page.locator('.notice')).toHaveText("Couldn't make the zip. Close other tabs, then try again.");
    await expect(page.locator('.notice')).toBeInViewport();
    await page.evaluate(() => { (window as unknown as { failing: boolean }).failing = false; });
    await saved(page, () => saveAll(page).click());
    await expect(page.locator('.notice')).toBeHidden();
  });
});

test('two quick clicks make one zip, with an address that is given back later', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const w = window as unknown as { links: { href: string; type: string }[]; back: string[] };
    w.links = [];
    w.back = [];
    // The page can't fetch any more, so types are noted as addresses are made.
    const types = new Map<string, string>();
    const make = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (b: Blob) => { const u = make(b); types.set(u, b.type); return u; };
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (u) => { w.back.push(u); revoke(u); };
    document.addEventListener('click', (e) => {
      const a = (e.target as Element).closest('a');
      if (a) { w.links.push({ href: a.href, type: types.get(a.href)! }); e.preventDefault(); }
    });
  });
  await open(page);
  await drop(page, [{ name: 'chart.png', from: 'screen-chart.png' }]);
  await allDone(page);
  await saveAll(page).dblclick();
  await page.getByRole('button', { name: 'Save chart.png' }).click();
  const state = () => page.evaluate(() => {
    const w = window as unknown as { links: { href: string; type: string }[]; back: string[] };
    return { types: w.links.map((l) => l.type), back: w.links.filter((l) => w.back.includes(l.href)).length };
  });
  await expect.poll(async () => (await state()).types.sort()).toEqual(['application/zip', 'image/png']);
  expect((await state()).back).toBe(0);
  await page.clock.fastForward(61_000);
  expect((await state()).back).toBe(2);
});

test('Clear ends the workers', async ({ page }) => {
  await open(page);
  await drop(page, [{ name: 'chart.png', from: 'screen-chart.png' }, { name: 'form.png', from: 'screen-form.png' }]);
  await allDone(page);
  await page.getByRole('button', { name: 'Clear list' }).click();
  await expect.poll(() => page.workers().length).toBe(0);
});

test('private details are gone from what is saved', async ({ page }) => {
  await open(page);
  await drop(page, [{ name: 'gps.jpg', from: 'odd-gps.jpg' }]);
  await allDone(page);
  const { bytes } = await saved(page, () => page.getByRole('button', { name: 'Save gps.jpg' }).click());
  expect((await sharp(bytes).metadata()).exif).toBeUndefined();
  expect(bytes.includes('Test Person')).toBe(false);
});

test('comparing shows both real pictures', async ({ page }) => {
  await open(page);
  await drop(page, [{ name: 'map.png', from: 'screen-map.png' }]);
  await page.getByRole('button', { name: 'Compare map.png' }).click();
  const pictures = page.locator('dialog.compare img, dialog[open] img');
  await expect(pictures).toHaveCount(2);
  for (const i of [0, 1]) await expect.poll(() => pictures.nth(i).evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1280);
});

test('nothing goes over the network once the page is ready', async ({ page }) => {
  await open(page);
  const asked: string[] = [];
  page.on('request', (r) => { if (!/^(blob|data):/.test(r.url())) asked.push(r.url()); });
  await drop(page, [{ name: 'Łódź 東京.png', from: 'screen-chart.png' }, { name: 'goose.jpg', from: 'photo-goose.jpg' }]);
  await allDone(page);
  await saved(page, () => saveAll(page).click());
  expect(asked).toEqual([]);
});

test('no worker starts before there is a picture', async ({ page }) => {
  await open(page);
  expect(page.workers()).toHaveLength(0);
  await drop(page, [{ name: 'chart.png', from: 'screen-chart.png' }]);
  await allDone(page);
  expect(page.workers().length).toBeGreaterThan(0);
});

test('says so when it could not load', async ({ page }) => {
  await page.route('**/*.wasm', (r) => r.abort());
  await page.goto('/');
  await expect(page.locator('.notice')).toHaveText("Bloodpix couldn't load. Check your connection, then reload the page.");
  await expect(page.getByRole('button', { name: /^Choose/ })).toBeDisabled();
});

test('says so when the browser is too old', async ({ page }) => {
  await page.addInitScript(() => { delete (window as { WebAssembly?: unknown }).WebAssembly; });
  await page.goto('/');
  await expect(page.locator('.notice')).toHaveText('This browser is too old for Bloodpix. Update it, or try another one.');
});

test('a slow start says so', async ({ page }) => {
  await page.route('**/*.wasm', () => {});   // never answers
  await page.goto('/');
  await expect(page.locator('.invite')).toHaveText('Getting ready');
  await expect(page.locator('[aria-live=polite]')).toHaveText('Getting ready');
});

test('pictures dropped while it loads wait their turn', async ({ page }) => {
  let letGo = () => {};
  const held = new Promise<void>((r) => { letGo = r; });
  await page.route('**/*.wasm', async (r) => { await held; await r.continue(); });
  await page.goto('/');
  await expect(page.locator('.drop')).toBeVisible();
  await drop(page, [{ name: 'early.png', from: 'screen-chart.png' }]);
  await expect(page.locator('.invite')).toHaveText('Getting ready');
  letGo();
  await expect(row(page, 'early.png')).toContainText('% less');
});

test('pictures can be chosen before the page has finished loading', async ({ page }) => {
  let letGo = () => {};
  const held = new Promise<void>((r) => { letGo = r; });
  await page.route('**/*.wasm', async (r) => { await held; await r.continue(); });
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.getByRole('button', { name: /^Choose/ })).toBeEnabled();
  await page.locator('input[type=file]').setInputFiles('test/corpus/screen-chart.png');
  await expect(page.locator('.invite')).toHaveText('Getting ready');
  expect(page.workers()).toHaveLength(0);
  letGo();
  await expect(row(page, 'screen-chart.png')).toContainText('% less');
});

test('501 pictures on a computer', async ({ page }) => {
  await open(page);
  await drop(page, Array.from({ length: 501 }, (_, i) => ({ name: `${i}.txt`, text: 'x' })));
  await expect(page.getByRole('listitem')).toHaveCount(500);
  await expect(page.locator('.notice')).toHaveText('500 at a time. Drop the rest when these are done.');
  await expect(page.locator('.failed')).toHaveText("500 couldn't be done", { timeout: 20_000 });
});

test.describe('on a phone', () => {
  const { viewport, userAgent, deviceScaleFactor, hasTouch } = devices['Pixel 7'];
  test.use({ viewport, userAgent, deviceScaleFactor, hasTouch, isMobile: true });
  test.skip(({ browserName }) => browserName === 'firefox', 'Firefox cannot pretend to be a phone');

  test('51 pictures: the first 50 run, one at a time', async ({ page }) => {
    await open(page);
    await drop(page, Array.from({ length: 51 }, (_, i) => ({ name: `p${i}.jpg`, from: 'odd-turned-6.jpg' })));
    await expect(page.locator('.notice')).toHaveText('50 at a time on phones. Drop the rest when these are done.');
    await expect(page.getByRole('listitem')).toHaveCount(50);
    await expect.poll(() => page.workers().length).toBe(1);
    await expect(saveAll(page)).toBeEnabled({ timeout: 20_000 });
    expect(unzip((await saved(page, () => saveAll(page).click())).bytes).size).toBe(50);
  });
});
