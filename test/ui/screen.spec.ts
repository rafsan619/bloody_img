import { mkdirSync, writeFileSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import type { FailCode, FailDetail, Note } from '../../src/engine/types.ts';
import { formatSize, message, noteText, savedText, widthFor } from '../../src/ui/copy.ts';
import { drop, heard, open, row, tabKey } from './helpers.ts';

// Anything the security policy blocks, or any script error, fails the test.
const problems = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const seen: string[] = [];
  problems.set(page, seen);
  page.on('pageerror', (e) => { if (!aboutFiles.test(String(e))) seen.push(String(e)); });
  // WebKit complains about these tests' files, which are tiny pictures filled up with zeros. The page is not affected.
  const aboutFiles = /NotReadableError: The I\/O|Too much data buffered|^Cannot load blob:/;
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('favicon') && !aboutFiles.test(m.text()) && !m.location().url.includes('favicon')) seen.push(m.text()); });
});
test.afterEach(({ page }) => { expect(problems.get(page)).toEqual([]); });

const stretch = (page: Page, selector: string) =>
  page.locator(selector).evaluate((e) => parseFloat(getComputedStyle(e).fontStretch));
const calls = (page: Page) => page.evaluate(() => {
  const { added, reruns, cancelled } = window.bloodpix.engine;
  return { added, reruns, cancelled };
});

test.describe('starting', () => {
  test('dropping 3 files starts work with no further click', async ({ page }) => {
    await open(page);
    await drop(page, [{ name: 'a.png' }, { name: 'b.png' }, { name: 'c.png' }]);
    await expect(page.getByRole('listitem')).toHaveCount(3);
    await expect(page.getByRole('button', { name: /^Save [abc]\.png$/ })).toHaveCount(3);
    expect((await calls(page)).added).toEqual(['a.png', 'b.png', 'c.png'].map((name) => (
      { name, settings: { format: 'same', quality: 80, maxEdge: null } })));
  });

  test('a file dropped outside the drop area is still taken', async ({ page }) => {
    await open(page);
    const data = await page.evaluateHandle(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['x'], 'missed.png'));
      return dt;
    });
    await page.dispatchEvent('header', 'drop', { dataTransfer: data });
    await expect(row(page, 'missed.png')).toBeVisible();
  });

  test('a folder of 120 files gives 120 rows', async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      const all = Array.from({ length: 120 }, (_, i) => ({
        isFile: true, isDirectory: false, name: `p${i}.png`,
        file: (ok: (f: File) => void) => ok(new File(['x'], `p${i}.png`)),
      }));
      // Like a browser: at most 100 at a time, then an empty list at the end.
      const folder = {
        isFile: false, isDirectory: true, name: 'trip',
        createReader: () => { let at = 0; return { readEntries: (ok: (e: unknown[]) => void) => setTimeout(() => { ok(all.slice(at, at + 100)); at += 100; }) }; },
      };
      const e = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'dataTransfer', { value: { items: [{ kind: 'file', webkitGetAsEntry: () => folder, getAsFile: () => null }], files: [] } });
      document.querySelector('.drop')!.dispatchEvent(e);
    });
    await expect(page.getByRole('listitem')).toHaveCount(120);
    await expect(page.getByRole('listitem').last()).toContainText('trip/p119.png');
  });

  test('a real folder dragged from the computer', async ({ page, browserName }, info) => {
    test.skip(browserName !== 'chromium', 'only Chromium lets a test drag real files');
    const dir = info.outputPath('holiday');
    mkdirSync(`${dir}/day two`, { recursive: true });
    for (let i = 0; i < 118; i++) writeFileSync(`${dir}/p${i}.png`, 'x');
    writeFileSync(`${dir}/day two/a.png`, 'x');
    writeFileSync(`${dir}/day two/b.png`, 'x');
    writeFileSync(`${dir}/.DS_Store`, 'x');
    await open(page);
    const box = (await page.locator('.drop').boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const at = { x: box.x + 40, y: box.y + 40, data: { items: [], files: [dir], dragOperationsMask: 1 } };
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', { type, ...at });
    await expect(page.getByRole('listitem')).toHaveCount(120);
    await expect(row(page, 'holiday/day two/a.png')).toBeVisible();
  });

  test('pasting a picture adds a row', async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['x'], 'image.png', { type: 'image/png' }));
      // Not a ClipboardEvent: Firefox leaves the files out of one made by a script.
      document.dispatchEvent(Object.defineProperty(new Event('paste', { bubbles: true }), 'clipboardData', { value: dt }));
    });
    await expect(row(page, 'image.png')).toBeVisible();
  });

  test('too many files: the first ones run, and the page says so', async ({ page }) => {
    await open(page, '?max=3');
    await drop(page, ['a', 'b', 'c', 'd'].map((n) => ({ name: `${n}.png` })));
    await expect(page.getByRole('listitem')).toHaveCount(3);
    await expect(page.locator('.notice')).toHaveText('3 at a time. Drop the rest when these are done.');
    // Once those are done, the rest fit.
    await expect(page.getByRole('button', { name: /^Save .\.png$/ })).toHaveCount(3);
    await drop(page, [{ name: 'd.png' }]);
    await expect(page.getByRole('listitem')).toHaveCount(4);
    await expect(page.locator('.notice')).toBeHidden();

    await open(page, '?phone=1');
    await drop(page, Array.from({ length: 51 }, (_, i) => ({ name: `p${i}.png` })));
    await expect(page.getByRole('listitem')).toHaveCount(50);
    await expect(page.locator('.notice')).toHaveText('50 at a time on phones. Drop the rest when these are done.');
  });
});

test.describe('fonts', () => {
  test('pictures that arrive before the fonts are held, then taken', async ({ page, browserName }, info) => {
    test.skip(browserName !== 'chromium', 'only Chromium lets a test drag real files');
    const dir = info.outputPath('trip');
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/inside.png`, 'x');
    writeFileSync(info.outputPath('Łódź.png'), 'x');
    let letGo = () => {};
    const held = new Promise<void>((r) => { letGo = r; });
    await page.route('**/*.woff2', async (r) => { await held; await r.continue(); });
    await page.goto('/test/ui/screen.html', { waitUntil: 'commit' });   // "load" would wait for the fonts
    const choose = page.getByRole('button', { name: 'Choose' });
    await expect(choose).toBeVisible();
    await expect(page.locator('.app.ready')).toHaveCount(0);
    await expect(page.locator('.invite')).toHaveText('Drop pictures or folders here');

    // A real drop: the browser empties it as soon as the event is over.
    const box = (await page.locator('.drop').boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const at = { x: box.x + 40, y: box.y + 40, data: { items: [], files: [info.outputPath('Łódź.png'), dir], dragOperationsMask: 1 } };
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', { type, ...at });
    await expect(page.locator('.invite')).toHaveText('Getting ready');
    await expect(page.locator('[aria-live=polite]')).toHaveText('Getting ready');
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['x'], 'pasted.png'));
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    });
    await page.waitForTimeout(200);
    expect((await calls(page)).added).toEqual([]);

    const asked: string[] = [];
    letGo();
    await expect(page.locator('.app.ready')).toBeVisible();
    page.on('request', (r) => { if (!r.url().startsWith('blob:')) asked.push(r.url()); });
    await expect(page.locator('.name')).toHaveText(['Łódź.png', 'trip/inside.png', 'pasted.png']);
    await expect(page.getByRole('button', { name: /^Save .*\.png$/ })).toHaveCount(3);
    await expect(page.locator('.invite')).toHaveText('Drop pictures or folders here');
    expect(await page.evaluate(() => [...document.fonts].map((f) => f.status))).toEqual(Array(4).fill('loaded'));
    await page.waitForTimeout(500);
    expect(asked).toEqual([]);
  });

  test('a font that fails, or never answers, does not lock people out', async ({ page }) => {
    await page.route('**/*.woff2', (r) => r.abort());
    await open(page);
    await page.unroute('**/*.woff2');
    await page.route('**/*.woff2', () => {});   // no answer at all
    await page.goto('/test/ui/screen.html', { waitUntil: 'commit' });
    await expect(page.locator('.app.ready')).toBeVisible({ timeout: 4500 });
    problems.get(page)!.length = 0;   // the aborted downloads
  });

  test('file names in any alphabet cause no request', async ({ page }) => {
    await open(page);
    const asked: string[] = [];
    page.on('request', (r) => { if (!r.url().startsWith('blob:')) asked.push(r.url()); });
    await drop(page, ['Łódź.png', 'Hạ Long buổi sáng.png', 'Ωμέγα Δ.png', '写真.png', '≤½‰.png'].map((name) => ({ name })));
    await expect(page.getByRole('button', { name: /^Save .*\.png$/ })).toHaveCount(5);
    await page.waitForTimeout(500);
    expect(asked).toEqual([]);
  });
});

test.describe('wording', () => {
  const computer = { phone: false, limits: { maxPixels: 48_000_000, maxBytes: 150_000_000 } };
  const phone = { phone: true, limits: { maxPixels: 24_000_000, maxBytes: 40_000_000 } };

  const failures: [FailCode, FailDetail | undefined, string][] = [
    ['heic', undefined, "Can't open HEIC yet. Export it as JPEG first."],
    ['avif', undefined, "Can't open AVIF yet. Try JPEG, PNG or WebP."],
    ['unsupported', undefined, 'Not a picture we can open. Try JPEG, PNG or WebP.'],
    ['damaged', undefined, "This file is damaged and can't be opened."],
    ['too-many-pixels', { megapixels: 62 }, 'Too large (62 megapixels, limit 48). Make it smaller in another app first.'],
    ['too-many-bytes', undefined, 'This file is over 150 MB, the limit here.'],
    ['webp-too-long', undefined, 'WebP allows 16,383 pixels per side. Choose PNG, or a smaller longest side.'],
    ['jpeg-too-long', undefined, 'JPEG allows 65,535 pixels per side. Choose PNG, or a smaller longest side.'],
    ['out-of-memory', undefined, 'Not enough memory. Close other tabs, then try again.'],
    ['crashed', undefined, "Couldn't finish this one. Try it again on its own."],
    ['timed-out', undefined, "Couldn't finish this one. Try it again on its own."],
  ];
  const notes: [Note, number, string][] = [
    ['kept', 1, 'Already small. Kept yours.'],
    ['animated-kept', 1, "Moving pictures aren't supported yet. Kept yours."],
    ['looks-like-photo', 0.9, 'This looks like a photo. JPEG would be much smaller.'],
    ['looks-like-clear-photo', 0.9, 'This looks like a photo. JPEG would be much smaller, but its clear parts would turn white.'],
    ['bigger-than-original', 1.18, '18% larger than the original.'],
  ];

  test('every failure and note shows its text', async ({ page }) => {
    await open(page);
    await drop(page, [
      ...failures.map(([fail, detail]) => ({ name: `${fail}.bin`, plan: { fail, ...(detail ? { detail } : {}) } })),
      ...notes.map(([note, after]) => ({ name: `note-${note}.png`, plan: { notes: [note], after } })),
    ]);
    for (const [code, , text] of failures) await expect(row(page, `${code}.bin`).locator('.status')).toHaveText(text);
    for (const [note, , text] of notes) await expect(row(page, `note-${note}.png`).locator('.status')).toHaveText(text);
  });

  test('phones get their own limits', () => {
    expect(message('too-many-pixels', { megapixels: 62.4 }, phone)).toBe('Too large for this phone (62 megapixels, limit 24). Try it on a computer.');
    expect(message('too-many-bytes', undefined, phone)).toBe('This file is over 40 MB, the limit here.');
  });

  test('a picture just over the limit never reads "48 megapixels, limit 48"', () => {
    expect(message('too-many-pixels', { megapixels: 48.02 }, computer)).toBe('Too large (48.1 megapixels, limit 48). Make it smaller in another app first.');
    expect(message('too-many-pixels', undefined, computer)).toBe('Too large (limit 48 megapixels). Make it smaller in another app first.');
  });

  test('sizes use 1,000 bytes to a KB and read naturally', () => {
    expect([1, 90, 2_678, 41_600, 999_600, 4_200_000, 40_000_000, 1_200_000_000].map(formatSize))
      .toEqual(['1 byte', '90 bytes', '2.7 KB', '42 KB', '1 MB', '4.2 MB', '40 MB', '1.2 GB']);
  });

  test('a tiny change is never called 0%, nor a huge one 100%', () => {
    expect(savedText(1000, 999)).toBe('Under 1% less');
    expect(savedText(100_000, 1)).toBe('99% less');
    expect(savedText(1000, 1000)).toBe('Same size');
    expect(noteText('bigger-than-original', 1000, 1001)).toBe('Under 1% larger than the original.');
  });

  test('a file name is only ever text', async ({ page }) => {
    await open(page);
    const name = '<img src=x onerror="document.body.dataset.hit=1"><b>bold<b>.png';
    await page.evaluate((name) => {
      const file = new File(['x'], name);
      const inner = { isFile: true, isDirectory: false, name, file: (ok: (f: File) => void) => ok(file) };
      let left: unknown[] = [inner];
      const folder = { isFile: false, isDirectory: true, name: '<i>trip<i>', createReader: () => ({ readEntries: (ok: (e: unknown[]) => void) => { ok(left); left = []; } }) };
      const e = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'dataTransfer', { value: { items: [{ kind: 'file', webkitGetAsEntry: () => folder, getAsFile: () => null }], files: [] } });
      document.dispatchEvent(e);
    }, name);
    await expect(page.locator('.name')).toHaveText(`<i>trip<i>/${name}`);
    await expect(page.locator('.name :is(img, b, i)')).toHaveCount(0);
    await expect(page.locator('body')).not.toHaveAttribute('data-hit');
  });

  test('the HEIC row explains why', async ({ page }) => {
    await open(page);
    await drop(page, [{ name: 'scan.heic', plan: { fail: 'heic' } }]);
    const why = page.getByRole('button', { name: 'Why' });
    await expect(why).toHaveAttribute('aria-expanded', 'false');
    await why.click();
    await expect(why).toHaveAttribute('aria-expanded', 'true');
    await expect(row(page, 'scan.heic')).toContainText('only Safari can open HEIC');
  });
});

test.describe('the squeeze', () => {
  test('widthFor', () => {
    expect(widthFor(100, 26)).toBe(76);
    expect(widthFor(100, 100)).toBe(150);
    expect(widthFor(100, 0)).toBe(50);
    expect(widthFor(100, 180)).toBe(150);
    expect(widthFor(0, 0)).toBe(150);
  });

  test('the new size starts wide and narrows', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await open(page);
    // Note every width the new size passes through.
    await page.evaluate(() => {
      const seen: number[] = [];
      (window as unknown as { seen: number[] }).seen = seen;
      const look = () => {
        const e = document.querySelector('.after');
        if (e?.checkVisibility()) seen.push(parseFloat(getComputedStyle(e).fontStretch));
        requestAnimationFrame(look);
      };
      look();
    });
    await drop(page, [{ name: 'beach.png', size: 100_000, plan: { after: 0.26 } }]);
    await expect.poll(() => stretch(page, '.after')).toBe(76);
    const seen = await page.evaluate(() => (window as unknown as { seen: number[] }).seen);
    expect(seen[0]).toBeGreaterThan(100);
    // The letters really change: the same text is much narrower than at full
    // width. Measures the text, because its box is a fixed column.
    const [now, wide] = await page.locator('.after').evaluate((e: HTMLElement) => {
      const text = document.createRange();
      text.selectNodeContents(e);
      const now = text.getBoundingClientRect().width;
      e.style.transition = 'none';
      e.style.setProperty('--width', '150%');
      return [now, text.getBoundingClientRect().width];
    });
    expect(now! / wide!).toBeLessThan(0.7);
  });

  test('with reduced motion it is narrow straight away', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    await page.evaluate(() => {
      new MutationObserver((_, o) => {
        const e = document.querySelector('.after');
        if (!e?.checkVisibility()) return;
        o.disconnect();
        document.body.dataset.first = getComputedStyle(e).fontStretch;
      }).observe(document.body, { subtree: true, childList: true, attributes: true });
    });
    await drop(page, [{ name: 'beach.png', size: 100_000, plan: { after: 0.26 } }]);
    await expect(page.locator('body')).toHaveAttribute('data-first', '76%');
  });

  test('a kept file does not move, and shows one size', async ({ page }) => {
    await open(page);
    await drop(page, [{ name: 'logo.png', plan: { notes: ['kept'], after: 0.99 } }]);
    await expect(row(page, 'logo.png').locator('.status')).toHaveText('Already small. Kept yours.');
    await expect(page.locator('.after')).toBeHidden();
    expect(await stretch(page, '.before')).toBe(150);
  });
});

test.describe('settings', () => {
  test('moving the slider re-runs once, 300 ms after the last move', async ({ page }) => {
    await page.clock.install({ time: 0 });
    await open(page);
    await page.clock.pauseAt(60_000);   // from here, time only moves when told to
    await drop(page, [{ name: 'a.png', size: 100_000, plan: { after: 0.5 } }]);
    await page.clock.runFor(2000);
    await expect(row(page, 'a.png').locator('.after')).toContainText('50 KB');
    await page.evaluate(() => { window.bloodpix.engine.plans['a.png'] = { after: 0.25, hold: 'saving' }; });

    const slider = page.getByRole('slider', { name: 'Quality' });
    await slider.focus();
    for (let i = 0; i < 3; i++) { await slider.press('ArrowLeft'); await page.clock.runFor(250); }
    expect((await calls(page)).reruns).toEqual([]);
    // The old size is still there, but it no longer counts as finished.
    await expect(row(page, 'a.png').locator('.after')).toContainText('50 KB');
    await expect(page.getByRole('button', { name: 'Save a.png' })).toBeHidden();

    await page.clock.runFor(60);
    expect((await calls(page)).reruns).toEqual([{ names: ['a.png'], settings: { format: 'same', quality: 77, maxEdge: null } }]);
    await page.clock.runFor(2000);
    await expect(row(page, 'a.png').locator('.status')).toHaveText('Saving');
    await expect(row(page, 'a.png').locator('.after')).toContainText('50 KB');

    await page.evaluate(() => window.bloodpix.engine.release('a.png'));
    await page.clock.runFor(100);
    await expect(row(page, 'a.png').locator('.after')).toContainText('25 KB');
    expect((await calls(page)).reruns).toHaveLength(1);
  });

  test('moving the slider away and back does no work', async ({ page }) => {
    await open(page);
    await drop(page, [{ name: 'a.png' }]);
    await expect(page.getByRole('button', { name: 'Save a.png' })).toBeVisible();
    const slider = page.getByRole('slider', { name: 'Quality' });
    await slider.press('ArrowLeft');
    await slider.press('ArrowRight');
    await expect(page.getByRole('button', { name: 'Save a.png' })).toBeVisible();
    await page.waitForTimeout(400);
    expect((await calls(page)).reruns).toEqual([]);
  });

  test('format and longest side reach the engine; hopeless files are left alone', async ({ page }) => {
    await open(page);
    await drop(page, [{ name: 'a.png' }, { name: 'b.heic', plan: { fail: 'heic' } }, { name: 'c.png', plan: { fail: 'webp-too-long' } }]);
    await expect(row(page, 'c.png').locator('.status')).toContainText('WebP allows');
    await page.getByLabel('Format').selectOption('webp');
    await page.getByLabel('Longest side').selectOption({ label: '1,920 pixels' });
    await expect.poll(async () => (await calls(page)).reruns).toEqual([
      { names: ['a.png', 'c.png'], settings: { format: 'webp', quality: 80, maxEdge: 1920 } }]);
  });

  test('on a phone the settings open from the bottom', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 700 });
    await open(page, '?phone=1');
    await expect(page.getByRole('slider', { name: 'Quality' })).toBeHidden();
    const button = page.getByRole('button', { name: 'Settings' });
    await button.click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog.getByRole('slider', { name: 'Quality' })).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(Math.round(box.y + box.height)).toBe(700);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
    // Turning the device wide moves the same settings beside the list.
    await page.setViewportSize({ width: 1000, height: 700 });
    await expect(page.getByRole('slider', { name: 'Quality' })).toBeVisible();
    await expect(button).toBeHidden();
  });
});

test.describe('rows', () => {
  test('cancel stops one picture, and Try again starts it over', async ({ page }) => {
    await open(page);
    await drop(page, [{ name: 'trip.png', plan: { hold: 'resizing' } }, { name: 'ok.png' }]);
    await expect(row(page, 'trip.png').locator('.status')).toHaveText('Resizing');
    await page.getByRole('button', { name: 'Cancel trip.png' }).focus();
    await page.keyboard.press('Enter');
    await expect(row(page, 'trip.png').locator('.status')).toHaveText('Cancelled.');
    expect((await calls(page)).cancelled).toEqual(['trip.png']);
    await expect(page.getByRole('button', { name: 'Try again trip.png' })).toBeFocused();
    await page.evaluate(() => { window.bloodpix.engine.plans['trip.png'] = {}; });
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Save trip.png' })).toBeVisible();
  });

  test('one failure leaves the rest alone, and can be tried again', async ({ page }) => {
    await open(page);
    await drop(page, [{ name: 'bad.png', plan: { fail: 'crashed' } }, { name: 'good.png' }]);
    await expect(page.getByRole('button', { name: 'Save good.png' })).toBeVisible();
    await page.evaluate(() => { window.bloodpix.engine.plans['bad.png'] = {}; });
    await page.getByRole('button', { name: 'Try again bad.png' }).click();
    await expect(page.getByRole('button', { name: 'Save bad.png' })).toBeVisible();
  });

  test('late news about a row that is not running is ignored', async ({ page }) => {
    await open(page);
    await drop(page, [{ name: 'gone.png', plan: { hold: 'saving' } }, { name: 'done.png', size: 10_000, plan: { after: 0.5 } }]);
    await expect(page.getByRole('button', { name: 'Save done.png' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel gone.png' }).click();
    await page.evaluate(() => {
      const { events } = window.bloodpix.engine;
      const result = { bytes: new Uint8Array(1), kind: 'png' as const, width: 1, height: 1, notes: [] };
      events!.onStage(1, 'resizing');
      events!.onDone(1, result);
      events!.onFail(1, 'crashed');
      events!.onDone(2, result);
      events!.onFail(2, 'crashed');
      events!.onDone(99, result);
    });
    await expect(row(page, 'gone.png').locator('.status')).toHaveText('Cancelled.');
    await expect(row(page, 'done.png').locator('.after')).toHaveText('5 KB');
    await expect(page.locator('.total')).toHaveText('1 picture, 5 KB smaller');
  });

  test('Clear list stops running pictures, and a waiting settings change', async ({ page }) => {
    await open(page);
    await drop(page, [{ name: 'a.png', plan: { hold: 'saving' } }, { name: 'b.png' }]);
    await expect(page.getByRole('button', { name: 'Save b.png' })).toBeVisible();
    await page.getByRole('slider', { name: 'Quality' }).press('ArrowLeft');
    await page.getByRole('button', { name: 'Clear list' }).click();
    expect((await calls(page)).cancelled).toEqual(['a.png']);
    // Pictures dropped straight afterwards run once, with the new setting.
    await drop(page, [{ name: 'c.png', plan: { hold: 'saving' } }]);
    await page.waitForTimeout(450);
    const { added, reruns } = await calls(page);
    expect(added.at(-1)).toEqual({ name: 'c.png', settings: { format: 'same', quality: 79, maxEdge: null } });
    expect(reruns).toEqual([]);
  });

  test('the same file can be chosen twice', async ({ page }) => {
    await open(page);
    const picker = page.locator('input[type=file]');
    const file = { name: 'a.png', mimeType: 'image/png', buffer: Buffer.alloc(9000) };
    await picker.setInputFiles(file);
    await expect(page.getByRole('listitem')).toHaveCount(1);
    // A browser says nothing when the choice equals the last one, so the last
    // one must be forgotten. The test tool always speaks up: look at the field.
    expect(await picker.inputValue()).toBe('');
    await picker.setInputFiles(file);
    await expect(page.getByRole('listitem')).toHaveCount(2);
  });

  test('when a picture fails under the Cancel button, focus stays on its row', async ({ page }) => {
    await open(page);
    await drop(page, [{ name: 'a.png' }, { name: 'bad.png', plan: { hold: 'opening' } }]);
    await page.getByRole('button', { name: 'Cancel bad.png' }).focus();
    await page.evaluate(() => {
      window.bloodpix.engine.plans['bad.png']!.fail = 'damaged';
      window.bloodpix.engine.events!.onFail(2, 'damaged');
    });
    await expect(row(page, 'bad.png').locator('.status')).toHaveText("This file is damaged and can't be opened.");
    await expect(row(page, 'bad.png')).toBeFocused();
  });

  test('files with the same name in different folders are told apart', async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      const folder = (name: string) => {
        let left: unknown[] = [{ isFile: true, isDirectory: false, name: 'a.png', file: (ok: (f: File) => void) => ok(new File(['x'], 'a.png')) }];
        return { kind: 'file', getAsFile: () => null, webkitGetAsEntry: () => ({ isFile: false, isDirectory: true, name, createReader: () => ({ readEntries: (ok: (e: unknown[]) => void) => { ok(left); left = []; } }) }) };
      };
      const e = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'dataTransfer', { value: { items: [folder('one'), folder('two')], files: [] } });
      document.dispatchEvent(e);
    });
    await expect(page.getByRole('button', { name: 'Save one/a.png', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save two/a.png', exact: true })).toBeVisible();
  });

  test('Save and Save all hand over the finished pictures', async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      const w = window as unknown as { saves: string[] };
      w.saves = [];
      document.addEventListener('click', (e) => {
        const link = (e.target as Element).closest('a');
        if (link) { w.saves.push(link.download); e.preventDefault(); }
      });
    });
    await drop(page, [{ name: 'a.png' }, { name: 'bad.png', plan: { fail: 'damaged' } }, { name: 'c.png', plan: { hold: 'saving' } }]);
    await page.getByRole('button', { name: 'Save a.png' }).click();
    const all = page.getByRole('button', { name: 'Save all as zip' });
    await expect(all).toBeDisabled();
    await page.evaluate(() => window.bloodpix.engine.release('c.png'));
    await all.click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { saves: string[] }).saves))
      .toEqual(['a-small.png', 'bloodpix-pictures.zip']);
  });

  test('the batch is announced once, when it is done', async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      const w = window as unknown as { said: string[] };
      w.said = [];
      new MutationObserver(() => { const t = document.querySelector('[aria-live]')!.textContent!; if (t) w.said.push(t); })
        .observe(document.querySelector('[aria-live]')!, { childList: true, characterData: true, subtree: true });
    });
    await expect(page.locator('[aria-live], [role=status], [role=alert]')).toHaveCount(1);
    await expect(page.locator('[aria-live]')).toHaveAttribute('aria-live', 'polite');
    await drop(page, [0, 1, 2, 3].map((i) => ({ name: `p${i}.png`, size: 2_000_000, plan: { after: 0.2625 } })));
    await expect(page.locator('.total')).toHaveText('4 pictures, 5.9 MB smaller');
    await expect.poll(() => page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual(['4 pictures done, 5.9 MB smaller']);
  });

  test('the summary is heard while Settings is open, and again when nothing changed', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'only Chromium tells a test what screen readers hear');
    await page.setViewportSize({ width: 375, height: 700 });
    await open(page);
    await drop(page, [{ name: 'a.png', size: 2_000_000, plan: { after: 0.5, hold: 'saving' } }]);
    await page.getByRole('button', { name: 'Settings' }).click();
    expect(await heard(page)).not.toContain('Bloodpix');   // the page behind is out of reach
    await page.evaluate(() => window.bloodpix.engine.release('a.png'));
    await expect.poll(() => heard(page)).toContain('1 picture done, 1 MB smaller');

    // The same words a second time must be a new message, or they go unsaid.
    await page.evaluate(() => {
      new MutationObserver(() => { document.body.dataset.again = 'yes'; })
        .observe(document.querySelector('[aria-live]')!, { childList: true, subtree: true, characterData: true });
    });
    await page.getByRole('slider', { name: 'Quality' }).press('ArrowLeft');
    await expect(page.locator('body')).toHaveAttribute('data-again', 'yes');
    expect(await heard(page)).toContain('1 picture done, 1 MB smaller');

    await page.keyboard.press('Escape');
    await expect.poll(() => heard(page)).toContain('Bloodpix');
    await expect(page.locator('.app > [aria-live]')).toHaveCount(1);
  });

  test('only a long list skips rows away from the screen', async ({ page }) => {
    await open(page);
    const skips = () => page.locator('.row').first().evaluate((e) => getComputedStyle(e).getPropertyValue('content-visibility'));
    await drop(page, Array.from({ length: 60 }, (_, i) => ({ name: `${i}.png` })));
    expect(await skips()).toBe('visible');
    await drop(page, [{ name: 'one more.png' }]);
    expect(await skips()).toBe('auto');
  });

  test('500 rows: small thumbnails, all released when the list is cleared', async ({ page }) => {
    await page.addInitScript(() => {
      const live = new Map<string, number>();
      (window as unknown as { live: typeof live }).live = live;
      const { createObjectURL, revokeObjectURL } = URL;
      URL.createObjectURL = (b) => { const u = createObjectURL.call(URL, b); live.set(u, (b as Blob).size); return u; };
      URL.revokeObjectURL = (u) => { live.delete(u); revokeObjectURL.call(URL, u); };
    });
    await open(page);
    await drop(page, Array.from({ length: 500 }, (_, i) => ({ name: `p${i}.png`, size: 200_000 })));
    await expect(page.locator('.total')).toContainText('500 pictures', { timeout: 20_000 });
    await expect(page.locator('.mount img').first()).toHaveJSProperty('complete', true);
    await expect(page.locator('.mount img[src]').first()).toBeVisible();
    const sizes = await expect.poll(() => page.evaluate(() => [...(window as unknown as { live: Map<string, number> }).live.values()]
      .filter((n) => n > 50_000).length)).toBe(0).then(() => page.evaluate(() => (window as unknown as { live: Map<string, number> }).live.size));
    expect(sizes).toBeGreaterThan(0);
    expect(sizes).toBeLessThan(100);   // only the rows near the screen
    await page.getByRole('button', { name: 'Clear list' }).click();
    await expect(page.getByRole('listitem')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as unknown as { live: Map<string, number> }).live.size)).toBe(0);
  });
});

test.describe('for everyone', () => {
  test('the whole flow works from the keyboard', async ({ page, browserName }) => {
    await open(page);
    await page.evaluate(() => {
      document.addEventListener('click', (e) => {
        const link = (e.target as Element).closest('a');
        if (link) { document.body.dataset.saved = `${document.body.dataset.saved ?? ''}${link.download};`; e.preventDefault(); }
      });
    });
    const tabTo = async (name: string) => {
      for (let i = 0; i < 20; i++) {
        await page.keyboard.press(tabKey(browserName));
        const here = await page.evaluate(() => {
          const e = document.activeElement as HTMLElement & { labels?: NodeListOf<HTMLLabelElement> };
          const ring = getComputedStyle(e);
          return { name: e.getAttribute('aria-label') ?? e.labels?.[0]?.textContent ?? e.textContent, ring: ring.outlineStyle !== 'none' && parseFloat(ring.outlineWidth) >= 2 };
        });
        expect(here.ring, `focus ring on ${here.name}`).toBe(true);
        if (here.name?.trim() === name) return;
      }
      throw new Error(`Tab never reached ${name}`);
    };
    const chooser = page.waitForEvent('filechooser');
    await tabTo('Choose');
    await page.keyboard.press('Enter');
    await (await chooser).setFiles([{ name: 'a.png', mimeType: 'image/png', buffer: Buffer.alloc(9000) }, { name: 'b.png', mimeType: 'image/png', buffer: Buffer.alloc(9000) }]);
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await tabTo('Quality');
    await page.keyboard.press('ArrowLeft');
    await tabTo('Format');
    // On a Mac the arrow opens a menu that belongs to the system, out of a test's reach.
    if (browserName === 'webkit') await page.getByLabel('Format').selectOption('jpeg');
    else await page.keyboard.press('ArrowDown');
    await expect.poll(async () => (await calls(page)).reruns.at(-1)?.settings).toEqual({ format: 'jpeg', quality: 79, maxEdge: null });
    await expect(page.getByRole('button', { name: 'Save all as zip' })).toBeEnabled();
    await tabTo('Save a.png');
    await page.keyboard.press('Space');
    await tabTo('Save all as zip');
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveAttribute('data-saved', 'a-small.jpg;bloodpix-pictures.zip;');
  });

  for (const [width, height] of [[1280, 800], [640, 400], [320, 640]] as const) {
    test(`at ${width} by ${height} the bottom line never covers the focused control`, async ({ page, browserName }) => {
      await page.setViewportSize({ width, height });
      await open(page);
      await drop(page, Array.from({ length: 15 }, (_, i) => ({ name: `p${i}.png`, plan: { after: 0.5 } })));
      await expect(page.getByRole('button', { name: 'Save all as zip' })).toBeEnabled();
      await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); scrollTo(0, 0); });
      // It stays in view on tall windows. Short ones have no room to spare for it.
      expect(await page.locator('.foot').evaluate((e) => e.getBoundingClientRect().bottom <= innerHeight)).toBe(height > 500);
      const covered: string[] = [];
      let stops = 0;
      for (; stops < 60; stops++) {
        await page.keyboard.press(tabKey(browserName));
        const at = await page.evaluate(async () => {
          // What a person sees: after the page has settled.
          for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
          const e = document.activeElement!;
          if (e === document.body) return null;
          const r = e.getBoundingClientRect();
          const foot = document.querySelector('.foot')!;
          const f = foot.getBoundingClientRect();
          const hidden = !foot.contains(e) && r.bottom > f.top && r.top < f.bottom;
          const outside = r.top < 0 || r.bottom > innerHeight;
          return { name: e.getAttribute('aria-label') ?? e.textContent, bad: hidden || outside };
        });
        if (!at) break;
        if (at.bad) covered.push(at.name ?? '');
      }
      expect(stops).toBeGreaterThan(30);
      expect(covered).toEqual([]);
    });
  }

  test('a button half under the bottom line can be clicked', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await open(page, '?phone=1');
    await drop(page, Array.from({ length: 12 }, (_, i) => ({ name: `${i}.png` })));
    await expect(page.locator('.total')).toContainText('12 pictures');
    const save = page.getByRole('button', { name: /^Saved? 6\.png$/ });
    const line = (await page.locator('.foot').boundingBox())!.y;
    // Again until it stays: Safari moves the page when rows it skipped turn out taller.
    await expect.poll(async () => {
      const off = await save.evaluate((e, line) => {
        const by = e.getBoundingClientRect().top - line + 14;
        scrollBy(0, by);
        return Math.abs(by);
      }, line);
      await page.waitForTimeout(150);
      return off;
    }).toBeLessThan(2);
    const box = (await save.boundingBox())!;
    expect(box.y).toBeLessThan(line - 8);
    expect(box.y + box.height).toBeGreaterThan(line + 8);
    // As long as a finger takes. The page must not move under it.
    await page.mouse.move(box.x + 20, line - 6);
    await page.mouse.down();
    await page.waitForTimeout(90);
    await page.mouse.up();
    await expect(save).toHaveText('Saved');
  });

  test('the slider keeps its track when the system picks the colours', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'Safari has no such mode, and its screenshots break the page policy');
    await page.emulateMedia({ forcedColors: 'active' });
    await open(page);
    const shot = PNG.sync.read(await page.locator('#quality').screenshot());
    const pixel = (x: number, y: number) => [...shot.data.subarray(4 * (y * shot.width + x), 4 * (y * shot.width + x) + 3)];
    const track = pixel(20, shot.height >> 1);
    const around = pixel(20, 6);
    expect(Math.abs(track[0]! - around[0]!)).toBeGreaterThan(100);
  });

  for (const width of [320, 1280]) {
    test(`at ${width} pixels: no sideways scrolling, no axe problems, big enough targets`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height: 800 });
      const check = async () => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        // Rows clip what sticks out instead of scrolling, so look for that too.
        const cut = await page.locator('.row *:visible').evaluateAll((all) => all
          .filter((e) => e.getBoundingClientRect().right > e.closest('.row')!.getBoundingClientRect().right + 0.5)
          .map((e) => `${e.className} ${e.textContent}`));
        expect(cut).toEqual([]);
        expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
        const small = await page.locator('button:visible, select:visible, input[type=range]:visible').evaluateAll((all) => all
          .map((e) => ({ t: e.textContent || e.id, r: e.getBoundingClientRect() }))
          .filter(({ r }) => r.width < 44 || r.height < 44).map(({ t, r }) => `${t} ${r.width}x${r.height}`));
        expect(small).toEqual([]);
      };
      await open(page, width === 320 ? '?phone=1' : '');
      await check();
      await drop(page, [
        { name: 'beach.png', size: 4_200_000, plan: { after: 0.26 } },
        { name: 'IMG_20270101_a_very_long_file_name_without_any_breaks_at_all_0001.png', size: 128_400_000, plan: { after: 0.97 } },
        { name: 'logo.png', plan: { notes: ['kept'] } },
        { name: 'big.png', plan: { notes: ['bigger-than-original'], after: 1.18 } },
        { name: 'cup.png', plan: { notes: ['looks-like-clear-photo'], after: 0.97 } },
        { name: 'dog.png', plan: { notes: ['looks-like-photo'] } },
        { name: 'trip.png', plan: { hold: 'resizing' } },
        { name: 'scan.heic', plan: { fail: 'heic' } },
      ]);
      await expect(row(page, 'scan.heic').getByRole('button', { name: 'Why' })).toBeVisible();
      await expect(row(page, 'trip.png').locator('.status')).toHaveText('Resizing');
      // Everything else first, so that no row moves under the click.
      await expect(page.locator('.total')).toHaveText('7 of 8 finished', { timeout: 15_000 });
      await page.evaluate(() => {
        const pressed: string[] = [];
        for (const type of ['mousedown', 'mouseup', 'click']) document.addEventListener(type, (e) => pressed.push(`${type} on ${(e.target as Element).outerHTML.slice(0, 90)}`), true);
        Object.assign(window, { pressed });
      });
      await page.getByRole('button', { name: 'Save as JPEG dog.png' }).click();
      const back = page.getByRole('button', { name: 'Back to PNG dog.png' });
      await expect(back).toBeVisible().catch(async () => {
        throw new Error(`Row: ${await row(page, 'dog.png').innerText()}\n${(await page.evaluate(() => (window as unknown as { pressed: string[] }).pressed)).join('\n')}`);
      });
      await check();
      if (width === 320) {
        await page.getByRole('button', { name: 'Settings' }).click();
        await check();
      }
    });
  }
});
