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
  await expect(page.locator('.app.ready')).toBeVisible();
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
        try { navigator.sendBeacon?.(`${url}?beacon`, 'x'); } catch {}
        try { new WebSocket(url.replace('http', 'ws')); } catch {}
        try { new EventSource(`${url}?events`); } catch {}   // Safari refuses at once
        import(/* @vite-ignore */ `${url}?import`).catch(() => {});
        for (const [tag, set] of [
          ['script', { src: '?script' }], ['iframe', { src: '?frame' }], ['video', { src: '?video' }], ['embed', { src: '?embed' }],
          ['link', { rel: 'stylesheet', href: '?style' }], ['link', { rel: 'prefetch', href: '?prefetch' }], ['link', { rel: 'modulepreload', href: '?module' }],
          ['link', { rel: 'preload', as: 'script', href: '?preload' }], ['link', { rel: 'icon', href: '?icon' }],
        ] as const) {
          const e = Object.assign(document.createElement(tag), set) as unknown as Record<string, string>;
          const at = 'src' in set ? 'src' : 'href';
          try {
            e[at] = url + (set as unknown as Record<string, string>)[at];
            document.head.append(e as unknown as Node);
          } catch {}
        }
        try { new Worker(`${url}?worker`).onerror = (e) => e.preventDefault(); } catch {}
        // A worker of someone else's making, from data that is already here.
        const nested = new Blob([`try { importScripts('${url}?inside') } catch {} fetch('${url}?insidefetch').catch(() => {})`]);
        try { new Worker(URL.createObjectURL(nested)); } catch {}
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
  await expect(dialog).toContainText('blocked itself from uploading, downloading or loading anything more');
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

test('the lock leaves WebAssembly alone, and nothing else that runs', async ({ page }) => {
  site = await serve();
  await open(page);
  expect(await page.evaluate(async () => {
    const empty = Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0]);
    const text = () => new Promise<string>((done) => {
      const s = document.createElement('script');
      s.textContent = 'window.ran = true';
      document.head.append(s);
      done('ran' in window ? 'ran' : 'blocked');
    });
    const evaluate = () => { try { return String((0, eval)('1')); } catch { return 'blocked'; } };
    return [await WebAssembly.compile(empty).then(() => 'works', String), await text(), evaluate()];
  })).toEqual(['works', 'blocked', 'blocked']);
});

test('works in a subfolder, as on GitHub Pages', async ({ page }) => {
  site = await serve({ folder: '/bloodpix/' });
  await open(page);
  await drop(page, ['screen-chart.png']);
  await expect(saveAll(page)).toBeEnabled();
  expect(site.seen.filter((u) => !u.startsWith('/bloodpix/'))).toEqual([]);
});

test('every file the page needs is stored, and nothing else', async () => {
  site = await serve();
  const sw = readFileSync('dist/sw.js', 'utf8');
  const files: string[] = Object.keys(JSON.parse(sw.match(/const FILES = (\{[^}]*\})/)![1]!));
  expect(sw).toMatch(/const VERSION = '[0-9a-f]{16}'/);
  expect(files).toContain('./');
  for (const f of files) expect(existsSync(`dist/${f === './' ? 'index.html' : f}`), f).toBe(true);
  for (const kind of ['.wasm', '.css', '.js', '.woff2', '.svg']) expect(files.some((f) => f.endsWith(kind)), kind).toBe(true);
  expect(files.filter((f) => /test|_headers|sw\.js|index\.html|social/.test(f))).toEqual([]);
});

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow' });

  for (const folder of ['/', '/bloodpix/']) test(`reloads and still compresses with the server gone, at ${folder}`, async ({ page }) => {
    site = await serve({ folder });
    await open(page);
    await stored(page);
    await site.close();
    await open(page);   // the same address again, with nobody there
    await drop(page, ['screen-chart.png']);
    await expect(saveAll(page)).toBeEnabled();
    await expect(page.getByRole('listitem')).toContainText('% less');
  });

  // Some hosts say that every answer depends on who asks. A browser asks for the
  // page's script in another way than it was stored, so it was not found again.
  test('opens offline from a host that sends Vary: Origin', async ({ page }) => {
    site = await serve({ headers: { Vary: 'Origin' } });
    await open(page);
    await stored(page);
    await site.close();
    await open(page);
    await drop(page, ['screen-chart.png']);
    await expect(saveAll(page)).toBeEnabled();
  });

  test('a new version waits to be asked', async ({ page }) => {
    site = await serve();
    await open(page);
    await stored(page);
    await page.reload();   // from now on the stored files answer
    await expect(page.locator('.app.ready')).toBeVisible();
    const update = page.getByRole('button', { name: 'Reload' });
    await expect(update).toBeHidden();

    site.swap.set('sw.js', readFileSync('dist/sw.js', 'utf8').replace(/const VERSION = '[0-9a-f]+'/, "const VERSION = 'fffffffffffffff1'"));
    await drop(page, ['screen-chart.png']);
    await page.reload();   // a page that is locked can't look for one itself: the browser does, on opening
    await expect(page.locator('.update')).toBeVisible();
    await drop(page, ['screen-chart.png']);
    await page.waitForTimeout(500);
    await expect(page.getByRole('listitem')).toHaveCount(1);   // it did not reload by itself
    expect((await page.evaluate(() => caches.keys())).length).toBe(2);   // and the old one still answers

    await Promise.all([page.waitForEvent('load'), update.click()]);
    await expect(page.locator('.app.ready')).toBeVisible();
    await expect(page.locator('.update')).toBeHidden();
    expect(await page.evaluate(() => caches.keys())).toEqual(['bloodpix / fffffffffffffff1']);
  });

  test('Reload works in a second tab as well', async ({ page, context }) => {
    site = await serve();
    await open(page);
    await stored(page);
    site.swap.set('sw.js', readFileSync('dist/sw.js', 'utf8').replace(/const VERSION = '[0-9a-f]+'/, "const VERSION = 'fffffffffffffff1'"));
    const other = await context.newPage();
    for (const p of [page, other]) { await open(p); await expect(p.locator('.update')).toBeVisible(); }
    for (const p of [page, other]) {
      await Promise.all([p.waitForEvent('load'), p.getByRole('button', { name: 'Reload' }).click()]);
      await expect(p.locator('.app.ready')).toBeVisible();
    }
  });

  test('a half-finished upload is never stored', async ({ page }) => {
    site = await serve();
    await open(page);
    await stored(page);
    // The new version's list is up, but one of its files is still something else.
    const sw = readFileSync('dist/sw.js', 'utf8');
    site.swap.set('sw.js', sw.replace(/const VERSION = '[0-9a-f]+'/, "const VERSION = 'fffffffffffffff2'"));
    site.swap.set('icon.svg', '<!doctype html><title>Not found</title>');
    await open(page);
    await page.waitForTimeout(1000);
    await expect(page.locator('.update')).toBeHidden();
    await site.close();
    await open(page);   // the old version still opens, with nobody there
  });

  test('comes back when the browser has cleared what was kept', async ({ page }) => {
    site = await serve();
    await open(page);
    await stored(page);
    await page.evaluate(async () => { for (const k of await caches.keys()) await caches.delete(k); });
    await open(page);
  });

  test('two copies on one address leave each other alone', async ({ page }) => {
    site = await serve({ folder: '/one/' });
    await open(page);
    await stored(page);
    await page.evaluate(() => caches.open('bloodpix /two/ 1'));
    site.swap.set('sw.js', readFileSync('dist/sw.js', 'utf8').replace(/const VERSION = '[0-9a-f]+'/, "const VERSION = 'fffffffffffffff3'"));
    await open(page);
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Reload' }).click()]);
    await expect.poll(() => page.evaluate(() => caches.keys())).toEqual(['bloodpix /two/ 1', 'bloodpix /one/ fffffffffffffff3']);
  });

  test('the emergency file gets people out of a broken version', async ({ page }) => {
    site = await serve();
    await open(page);
    await stored(page);
    // What is kept is broken: the page's script is gone from it.
    await page.evaluate(async () => {
      const store = await caches.open((await caches.keys())[0]!);
      for (const r of await store.keys()) if (r.url.endsWith('.js')) await store.put(r, new Response('throw 1', { headers: { 'Content-Type': 'text/javascript' } }));
    });
    await page.reload();
    await page.waitForTimeout(500);
    await expect(page.locator('.app.ready')).toHaveCount(0);
    site.swap.set('sw.js', readFileSync('docs/emergency/sw.js', 'utf8'));
    await page.reload();
    await expect(page.locator('.app.ready')).toBeVisible();
  });

  test('the licences open, and nothing unknown is asked for', async ({ page }) => {
    site = await serve();
    await open(page);
    await stored(page);
    await open(page);
    await page.getByRole('button', { name: 'How to check' }).click();
    const [licences] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name: 'Licences' }).click()]);
    await expect(licences.locator('body')).toContainText('SIL OPEN FONT LICENSE');
    site.seen.length = 0;
    await licences.evaluate(() => fetch('/unknown?data').catch(() => {}));
    expect(site.seen).toEqual([]);
  });
});
