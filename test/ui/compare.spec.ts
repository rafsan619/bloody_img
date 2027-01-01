import { readFileSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { heard, open } from './helpers.ts';

const photo = readFileSync(new URL('../corpus/photo-goose.jpg', import.meta.url)).toString('base64');

/** Drops a real photo, waits for it, and opens the comparison. */
async function start(page: Page, scale = 1): Promise<void> {
  await page.addInitScript(() => {
    const live = new Set<string>();
    (window as unknown as { live: typeof live }).live = live;
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = (b) => { const u = createObjectURL.call(URL, b); live.add(u); return u; };
    URL.revokeObjectURL = (u) => { live.delete(u); revokeObjectURL.call(URL, u); };
  });
  await open(page);
  await page.evaluate(({ photo, scale }) => {
    window.bloodpix.engine.plans['goose.jpg'] = { after: 0.4, scale };
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(photo), (c) => c.charCodeAt(0))], 'goose.jpg', { type: 'image/jpeg' }));
    document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, { photo, scale });
  await expect(page.locator('.mount img[src]')).toBeVisible();   // so only the comparison adds addresses later
  await page.getByRole('button', { name: 'Compare goose.jpg' }).click();
  await expect(page.getByRole('dialog', { name: 'goose.jpg' })).toBeVisible();
  await expect.poll(() => page.locator('.pair img').evaluateAll((all) => all.every((i) => (i as HTMLImageElement).naturalWidth > 0))).toBe(true);
}

const live = (page: Page) => page.evaluate(() => (window as unknown as { live: Set<string> }).live.size);
/** Where the original stops, in pixels from the left edge of the picture. */
const cut = (page: Page) => page.locator('.pair .original').evaluate((e) => {
  const { clipPath } = getComputedStyle(e);   // "inset(0px)" when nothing is cut
  if (!clipPath.startsWith('inset(')) throw new Error(`not cut: ${clipPath}`);
  return e.getBoundingClientRect().width - Number(/inset\(\S+ (\S+?)px/.exec(clipPath)?.[1] ?? 0);
});
const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;

test('arrow keys move the divider, on a slider called "Show original"', async ({ page }) => {
  await start(page);
  const slider = page.getByRole('slider', { name: 'Show original' });
  await expect(slider).toBeFocused();
  await expect(slider).toHaveValue('50');
  const width = (await box(page, '.pair')).width;
  expect(await cut(page)).toBeCloseTo(width / 2, 0);
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('60');
  expect(await cut(page)).toBeCloseTo(width * 0.6, 0);
  await page.keyboard.press('Home');
  expect(await cut(page)).toBeCloseTo(0, 0);
  await page.keyboard.press('End');
  expect(await cut(page)).toBeCloseTo(width, 0);
  // The line sits exactly on the edge of the original.
  await slider.fill('30');
  const pair = await box(page, '.pair');
  const line = await box(page, '.pair .line');
  expect(line.x + line.width / 2 - pair.x).toBeCloseTo(await cut(page), 0);
});

test('dragging on the picture moves the divider too', async ({ page }) => {
  await start(page);
  const pair = await box(page, '.pair');
  await page.mouse.move(pair.x + pair.width / 2, pair.y + 50);
  await page.mouse.down();
  await page.mouse.move(pair.x + pair.width / 4, pair.y + 80);
  await page.mouse.up();
  await expect(page.getByRole('slider', { name: 'Show original' })).toHaveValue('25');
});

test('Fit and 100% change the scale', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await start(page);
  const natural = await page.locator('.pair .original').evaluate((i: HTMLImageElement) => i.naturalWidth);
  const fit = page.getByRole('button', { name: 'Fit' });
  const full = page.getByRole('button', { name: '100%' });
  await expect(fit).toHaveAttribute('aria-pressed', 'true');
  const stage = await box(page, '.stage');
  const pair = await box(page, '.pair');
  expect(pair.width).toBeLessThan(natural);
  expect(pair.width).toBeLessThanOrEqual(stage.width);
  expect(pair.height).toBeLessThanOrEqual(stage.height);

  await full.click();
  await expect(full).toHaveAttribute('aria-pressed', 'true');
  await expect(fit).toHaveAttribute('aria-pressed', 'false');
  expect((await box(page, '.pair')).width).toBe(natural);
  // The divider stays in view: halfway across what can be seen, even after scrolling.
  const middle = async () => { const l = await box(page, '.pair .line'); return l.x + l.width / 2; };
  expect(Math.abs(await middle() - (stage.x + stage.width / 2))).toBeLessThan(12);
  await page.locator('.stage').evaluate((e) => { e.scrollLeft = 300; });
  await expect.poll(async () => Math.abs(await middle() - (stage.x + stage.width / 2))).toBeLessThan(12);

  await fit.click();
  expect((await box(page, '.pair')).width).toBe(pair.width);
});

test('Escape closes it, focus returns to Compare, and both addresses are released', async ({ page }) => {
  await start(page);
  const before = await live(page);
  expect(before).toBe(3);   // the thumbnail and the two pictures
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Compare goose.jpg' })).toBeFocused();
  await expect.poll(() => live(page)).toBe(1);   // the close event comes just after

  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Compare goose.jpg' })).toBeFocused();
  await expect.poll(() => live(page)).toBe(1);   // the close event comes just after
});

test('a resized result lines up with its original', async ({ page }) => {
  await start(page, 0.5);
  const [a, b] = await page.locator('.pair img').evaluateAll((all) => all.map((i) => (i as HTMLImageElement).naturalWidth));
  expect(a).not.toBe(b);
  for (const size of ['Fit', '100%']) {
    await page.getByRole('button', { name: size }).click();
    expect(await box(page, '.pair .result')).toEqual(await box(page, '.pair .original'));
  }
});

test('kept pictures have nothing to compare', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    window.bloodpix.engine.plans['logo.png'] = { notes: ['kept'], after: 1 };
    const dt = new DataTransfer();
    dt.items.add(new File(['x'], 'logo.png'));
    document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole('button', { name: 'Save logo.png' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Compare/ })).toHaveCount(0);
});

/** Drops a test picture as it is, and opens the comparison. */
async function startWith(page: Page, file: string): Promise<void> {
  await open(page);
  const data = readFileSync(new URL(`../corpus/${file}`, import.meta.url)).toString('base64');
  await page.evaluate(({ data, file }) => {
    window.bloodpix.engine.plans[file] = { after: 1 };
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], file, { type: 'image/png' }));
    document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, { data, file });
  await page.getByRole('button', { name: `Compare ${file}` }).click();
  await expect(page.locator('.pair')).toBeAttached();
  await expect(page.getByRole('button', { name: 'Fit' })).toHaveAttribute('aria-pressed', 'true');
}

for (const file of ['odd-1x20000.png', 'odd-1x1.png']) {
  test(`Fit shows ${file}, and keeps it inside the frame`, async ({ page }) => {
    await startWith(page, file);
    const pair = await box(page, '.pair');
    const stage = await box(page, '.stage');
    expect(pair.width).toBeGreaterThanOrEqual(32);
    expect(pair.height).toBeGreaterThanOrEqual(32);
    expect(pair.height).toBeLessThanOrEqual(stage.height);
    expect(await box(page, '.pair .result')).toEqual(await box(page, '.pair .original'));
  });
}

test('in a very small window the picture keeps its room and the rest scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 });
  await start(page);
  expect((await box(page, '.stage')).height).toBeGreaterThanOrEqual(128);
  expect((await box(page, '.pair')).height).toBeGreaterThan(40);
  await page.getByRole('button', { name: 'Close' }).focus();
  await expect(page.getByRole('button', { name: 'Close' })).toBeInViewport({ ratio: 1 });
  await page.getByRole('slider').focus();
  await expect(page.getByRole('slider')).toBeInViewport({ ratio: 1 });
});

test('a batch that finishes behind the comparison is still announced', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium tells a test what screen readers hear');
  await start(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.evaluate(() => {
    window.bloodpix.engine.plans['late.png'] = { after: 0.5, hold: 'saving' };
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(1_000_000)], 'late.png'));
    document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await page.getByRole('button', { name: 'Compare goose.jpg' }).click();
  await page.evaluate(() => window.bloodpix.engine.release('late.png'));
  await expect.poll(async () => (await heard(page)).some((t) => /^2 pictures done, .+ smaller$/.test(t))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.app > [aria-live]')).toHaveCount(1);   // back, not lost with the dialog
});

for (const width of [320, 1280]) {
  test(`at ${width} pixels it fits, and axe finds nothing`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await start(page);
    const dialog = await box(page, 'dialog[open]');
    expect(dialog.x).toBeGreaterThanOrEqual(0);
    expect(dialog.x + dialog.width).toBeLessThanOrEqual(width);
    expect(await page.locator('dialog[open]').evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight)).toBe(true);
    for (const size of ['Fit', '100%']) {
      await page.getByRole('button', { name: size }).click();
      expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
    }
    const small = await page.locator('dialog[open] :is(button, input):visible').evaluateAll((all) => all.filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width < 44 || r.height < 44;
    }).map((e) => e.outerHTML));
    expect(small).toEqual([]);
  });
}
