import { mkdirSync, writeFileSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { FailCode, FailDetail, Note } from '../../src/engine/types.ts';
import { formatSize, message, widthFor } from '../../src/ui/copy.ts';
import { drop, open, row } from './helpers.ts';

// Anything the security policy blocks, or any script error, fails the test.
const problems = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const seen: string[] = [];
  problems.set(page, seen);
  page.on('pageerror', (e) => seen.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('favicon') && !m.location().url.includes('favicon')) seen.push(m.text()); });
});
test.afterEach(({ page }) => { expect(problems.get(page)).toEqual([]); });

const stretch = (page: Page, selector: string) =>
  page.locator(selector).evaluate((e) => parseFloat(getComputedStyle(e).fontStretch));
const calls = (page: Page) => page.evaluate(() => {
  const { added, reruns, cancelled } = window.squeeze.engine;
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
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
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
    ['webp-too-long', undefined, 'WebP allows 16,384 pixels per side. Choose PNG, or a smaller longest side.'],
    ['jpeg-too-long', undefined, 'JPEG allows 65,535 pixels per side. Choose PNG, or a smaller longest side.'],
    ['out-of-memory', undefined, 'Not enough memory. Close other tabs, then try again.'],
    ['crashed', undefined, "Couldn't finish this one. Try it again on its own."],
    ['timed-out', undefined, "Couldn't finish this one. Try it again on its own."],
  ];
  const notes: [Note, number, string][] = [
    ['kept', 1, 'Already small. Kept yours.'],
    ['animated-kept', 1, "Moving pictures aren't supported yet. Kept yours."],
    ['looks-like-photo', 0.9, 'This looks like a photo. JPEG would be much smaller.'],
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
    await page.evaluate(() => { window.squeeze.engine.plans['a.png'] = { after: 0.25, hold: 'saving' }; });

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

    await page.evaluate(() => window.squeeze.engine.release('a.png'));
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
    await page.getByRole('button', { name: 'Cancel trip.png' }).click();
    await expect(row(page, 'trip.png').locator('.status')).toHaveText('Cancelled.');
    expect((await calls(page)).cancelled).toEqual(['trip.png']);
    await expect(page.getByRole('button', { name: 'Try again trip.png' })).toBeFocused();
    await page.evaluate(() => { window.squeeze.engine.plans['trip.png'] = {}; });
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Save trip.png' })).toBeVisible();
  });

  test('one failure leaves the rest alone, and can be tried again', async ({ page }) => {
    await open(page);
    await drop(page, [{ name: 'bad.png', plan: { fail: 'crashed' } }, { name: 'good.png' }]);
    await expect(page.getByRole('button', { name: 'Save good.png' })).toBeVisible();
    await page.evaluate(() => { window.squeeze.engine.plans['bad.png'] = {}; });
    await page.getByRole('button', { name: 'Try again bad.png' }).click();
    await expect(page.getByRole('button', { name: 'Save bad.png' })).toBeVisible();
  });

  test('Save and Save all hand over the finished pictures', async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      const w = window as unknown as { saves: unknown[] };
      w.saves = [];
      document.addEventListener('squeeze:save', (e) => {
        const { items, asZip } = (e as CustomEvent).detail;
        w.saves.push({ paths: items.map((i: { path: string }) => i.path), asZip });
      });
    });
    await drop(page, [{ name: 'a.png' }, { name: 'bad.png', plan: { fail: 'damaged' } }, { name: 'c.png', plan: { hold: 'saving' } }]);
    await page.getByRole('button', { name: 'Save a.png' }).click();
    const all = page.getByRole('button', { name: 'Save all as zip' });
    await expect(all).toBeDisabled();
    await page.evaluate(() => window.squeeze.engine.release('c.png'));
    await all.click();
    expect(await page.evaluate(() => (window as unknown as { saves: unknown[] }).saves))
      .toEqual([{ paths: ['a.png'], asZip: false }, { paths: ['a.png', 'c.png'], asZip: true }]);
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
  test('the whole flow works from the keyboard', async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      document.addEventListener('squeeze:save', (e) => { document.body.dataset.saved = `${document.body.dataset.saved ?? ''}${(e as CustomEvent).detail.items.length}`; });
    });
    const tabTo = async (name: string) => {
      for (let i = 0; i < 20; i++) {
        await page.keyboard.press('Tab');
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
    await page.keyboard.press('ArrowDown');
    await expect.poll(async () => (await calls(page)).reruns.at(-1)?.settings).toEqual({ format: 'jpeg', quality: 79, maxEdge: null });
    await expect(page.getByRole('button', { name: 'Save all as zip' })).toBeEnabled();
    await tabTo('Save a.png');
    await page.keyboard.press('Space');
    await tabTo('Save all as zip');
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveAttribute('data-saved', '12');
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
        { name: 'trip.png', plan: { hold: 'resizing' } },
        { name: 'scan.heic', plan: { fail: 'heic' } },
      ]);
      await expect(row(page, 'scan.heic').getByRole('button', { name: 'Why' })).toBeVisible();
      await expect(row(page, 'trip.png').locator('.status')).toHaveText('Resizing');
      await check();
      if (width === 320) {
        await page.getByRole('button', { name: 'Settings' }).click();
        await check();
      }
    });
  }
});
