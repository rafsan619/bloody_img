// The promise on the page: pictures stay on this device.
import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { hostHeaders, serve } from './server.ts';

const base64 = (name: string) => readFileSync(`test/corpus/${name}`).toString('base64');
const saveAll = (page: Page) => page.getByRole('button', { name: 'Save all as zip' });
let site: Awaited<ReturnType<typeof serve>>;
test.afterEach(() => site.close());

async function open(page: Page, url = site.url): Promise<void> {
  await page.goto(url);
  await expect(page.getByRole('button', { name: /^Choose/ })).toBeEnabled();
}

async function drop(page: Page, names: string[]): Promise<void> {
  const data = await page.evaluateHandle((files) => {
    const dt = new DataTransfer();
    for (const [name, b] of files) dt.items.add(new File([Uint8Array.from(atob(b!), (c) => c.charCodeAt(0))], name!));
    return dt;
  }, names.map((n) => [`Łódź 東京 ${n}`, base64(n)]));
  await page.dispatchEvent('.drop', 'drop', { dataTransfer: data });
}

/** Waits until the page's files are stored for use offline. */
const stored = (page: Page) => page.evaluate(async () => { await navigator.serviceWorker.ready; });

for (const [where, headers] of [['only the page’s own policy', false], ['a host that sends our headers', true]] as const) {
  test.describe(`with ${where}`, () => {
    test.beforeEach(async () => { site = await serve({ headers: headers ? hostHeaders() : {} }); });

    test('three pictures from drop to zip: nothing reaches the server', async ({ page }) => {
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(String(e)));
      await open(page);
      await page.waitForTimeout(300);
      site.seen.length = 0;
      await drop(page, ['screen-chart.png', 'photo-goose.jpg', 'odd-lossy.webp']);
      await expect(saveAll(page)).toBeEnabled();
      await Promise.all([page.waitForEvent('download'), saveAll(page).click()]);
      await page.getByRole('button', { name: /^Compare .*chart/ }).click();
      await expect(page.locator('dialog[open] img').first()).toBeVisible();
      expect(site.seen).toEqual([]);
      expect(problems).toEqual([]);
    });

    test('after the page is ready, it cannot reach the network even if it tries', async ({ page }) => {
      await open(page);
      await drop(page, ['screen-chart.png']);
      await expect(saveAll(page)).toBeEnabled();
      await page.waitForTimeout(300);
      site.seen.length = 0;
      const url = `${site.url}leak`;
      const tries = async (url: string) => {
        const blocked = (p: Promise<unknown>) => p.then(() => 'got out', () => 'blocked');
        const all = [await blocked(fetch(`${url}?fetch`))];
        if (typeof XMLHttpRequest !== 'undefined') all.push(await blocked(new Promise((ok, no) => { const x = new XMLHttpRequest(); x.onload = ok; x.onerror = no; x.open('GET', `${url}?xhr`); x.send(); })));
        return all;
      };
      expect(await page.evaluate(tries, url)).toEqual(['blocked', 'blocked']);
      // In one of our own workers, where the pictures are.
      expect(page.workers().length).toBeGreaterThan(0);
      expect(await page.workers()[0]!.evaluate(tries, url)).toEqual(['blocked', 'blocked']);
      await page.evaluate(async (url) => {
        const img = new Image();
        await new Promise((done) => { img.onload = img.onerror = done; img.src = `${url}?img`; });
        navigator.sendBeacon?.(`${url}?beacon`, 'x');
        try { new WebSocket(url.replace('http', 'ws')); } catch {}
        await new Promise((done) => setTimeout(done, 300));
      }, url);
      expect(site.seen).toEqual([]);
    });
  });
}

test('How to check says only what is true', async ({ page }) => {
  site = await serve();
  await open(page);
  const button = page.getByRole('button', { name: 'How to check' });
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Your pictures stay on this device' });
  await expect(dialog).toContainText('Turn on airplane mode');
  await expect(dialog).toContainText('it blocked its own connections before taking any picture');
  await expect(dialog).toContainText('extensions');
  await expect(dialog).not.toContainText(/impossible|guarantee|never leak/i);
  const [licences] = await Promise.all([page.waitForEvent('popup'), dialog.getByRole('link', { name: 'Licences' }).click()]);
  await expect(licences.locator('body')).toContainText('SIL OPEN FONT LICENSE');
  for (const name of ['libdeflate', 'image-rs', 'Anybody', 'Atkinson', 'Blood']) await expect(licences.locator('body')).toContainText(name);
  await licences.close();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
});

test('works in a subfolder, as on GitHub Pages', async ({ page }) => {
  site = await serve({ folder: '/bloody_img/' });
  await open(page);
  await drop(page, ['screen-chart.png']);
  await expect(saveAll(page)).toBeEnabled();
  expect(site.seen.filter((u) => !u.startsWith('/bloody_img/'))).toEqual([]);
});

test('every file the page needs is stored, and nothing else', async () => {
  site = await serve();
  const sw = readFileSync('dist/sw.js', 'utf8');
  const files: string[] = JSON.parse(sw.match(/const FILES = (\[[^\]]*\])/)![1]!);
  expect(sw).toMatch(/const VERSION = '[0-9a-f]{16}'/);
  expect(files).toContain('./');
  for (const f of files) expect(existsSync(`dist/${f === './' ? 'index.html' : f}`), f).toBe(true);
  for (const kind of ['.wasm', '.css', '.js', '.woff2', '.svg']) expect(files.some((f) => f.endsWith(kind)), kind).toBe(true);
  expect(files.filter((f) => /test|_headers|sw\.js|index\.html/.test(f))).toEqual([]);
});

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow' });

  for (const folder of ['/', '/bloody_img/']) test(`reloads and still compresses with the server gone, at ${folder}`, async ({ page }) => {
    site = await serve({ folder });
    await open(page);
    await stored(page);
    await site.close();
    await open(page);   // the same address again, with nobody there
    await drop(page, ['screen-chart.png']);
    await expect(saveAll(page)).toBeEnabled();
    await expect(page.getByRole('listitem')).toContainText('% less');
  });

  test('a new version waits to be asked', async ({ page }) => {
    site = await serve();
    await open(page);
    await stored(page);
    await page.reload();   // from now on the stored files answer
    await expect(page.getByRole('button', { name: /^Choose/ })).toBeEnabled();
    const update = page.getByRole('button', { name: 'Reload' });
    await expect(update).toBeHidden();

    site.swap.set('sw.js', readFileSync('dist/sw.js', 'utf8').replace(/const VERSION = '[0-9a-f]+'/, "const VERSION = 'fffffffffffffff1'"));
    await drop(page, ['screen-chart.png']);
    await page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.update()));
    await expect(page.locator('.update')).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(1);   // it did not reload by itself

    await Promise.all([page.waitForEvent('load'), update.click()]);
    await expect(page.getByRole('button', { name: /^Choose/ })).toBeEnabled();
    await expect(page.locator('.update')).toBeHidden();
    expect(await page.evaluate(() => caches.keys())).toEqual(['squeeze-fffffffffffffff1']);
  });
});
