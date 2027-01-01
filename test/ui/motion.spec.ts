// Movement must never get in the way: of speed, of finishing a task, or of
// people who asked their system for less of it.
import { expect, test } from '@playwright/test';
import { drop, open, row } from './helpers.ts';

const running = () => document.getAnimations().length;

test.use({ contextOptions: { reducedMotion: 'no-preference' } });

test.describe('with less motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('nothing moves, from start to finish', async ({ page }) => {
    // Watches every frame, so that nothing short slips through.
    await page.addInitScript(() => {
      const w = window as unknown as { moved: string[] };
      w.moved = [];
      const look = () => {
        for (const a of document.getAnimations()) w.moved.push(String((a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? 'script'));
        requestAnimationFrame(look);
      };
      look();
    });
    await open(page);
    await drop(page, [{ name: 'a.png' }, { name: 'b.png', plan: { hold: 'saving' } }]);
    await expect(row(page, 'a.png')).toContainText('% less');
    await page.evaluate(() => window.bloodpix.engine.release('b.png'));
    await page.getByRole('button', { name: 'Compare a.png' }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'How to check' }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Clear list' }).click();
    expect(await page.evaluate(() => (window as unknown as { moved: string[] }).moved)).toEqual([]);
  });
});

test('everything comes to rest', async ({ page }) => {
  await open(page);
  await drop(page, [{ name: 'a.png' }, { name: 'b.png' }]);
  await expect(page.getByRole('button', { name: 'Save all as zip' })).toBeEnabled();
  await expect.poll(() => page.evaluate(running), { timeout: 3000 }).toBe(0);
});

test('only pictures being worked on show it', async ({ page }) => {
  await open(page);
  await drop(page, Array.from({ length: 12 }, (_, i) => ({ name: `${i}.png`, plan: { hold: 'saving' as const } })));
  await expect(page.locator('.row.running')).toHaveCount(4);
  await page.evaluate(() => { for (let i = 0; i < 12; i++) window.bloodpix.engine.release(`${i}.png`); });
  await expect(page.locator('.row.running')).toHaveCount(0);
});

test('the page does not jump while it loads', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { jumped: number };
    w.jumped = 0;
    if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) return;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) w.jumped += (e as unknown as { value: number }).value; }).observe({ type: 'layout-shift', buffered: true });
  });
  await open(page);
  await page.waitForTimeout(1200);   // past the name's squeeze
  expect(await page.evaluate(() => (window as unknown as { jumped: number }).jumped)).toBeLessThan(0.01);
});

test('a batch can be cleared and filled again without waiting for anything', async ({ page }) => {
  await open(page);
  for (let i = 0; i < 4; i++) {
    await drop(page, [{ name: `${i}.png` }, { name: `x${i}.png` }]);
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await page.getByRole('button', { name: 'Clear list' }).click();
  }
  await expect(page.getByRole('listitem')).toHaveCount(0);
  await drop(page, [{ name: 'last.png' }]);
  await expect(row(page, 'last.png')).toContainText('% less');
});

test('pictures added right after one another keep their order', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    for (const name of ['first', 'second', 'third']) {
      const dt = new DataTransfer();
      dt.items.add(new File(['x'], `${name}.png`));
      document.querySelector('.drop')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }
  });
  await expect(page.locator('.name')).toHaveText(['first.png', 'second.png', 'third.png']);
});

test('the focused control is in view once things have settled', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page);
  await drop(page, Array.from({ length: 8 }, (_, i) => ({ name: `${i}.png` })));
  await expect(page.getByRole('button', { name: 'Save all as zip' })).toBeEnabled();
  await page.getByRole('button', { name: 'Save 5.png' }).focus();
  await expect.poll(() => page.evaluate(() => document.activeElement!.getBoundingClientRect().bottom <= document.querySelector('.foot')!.getBoundingClientRect().top)).toBe(true);
});

test('the divider in Compare ends where the slider is', async ({ page }) => {
  await open(page);
  await drop(page, [{ name: 'a.png' }]);
  await page.getByRole('button', { name: 'Compare a.png' }).click();
  const off = () => page.evaluate(() => {
    const [line, pair] = ['.line', '.pair'].map((s) => document.querySelector(s)!.getBoundingClientRect());
    return Math.abs(line!.left + line!.width / 2 - (pair!.left + pair!.width / 2));
  });
  await expect.poll(off).toBeLessThan(1);
});

test('a click counts while the page is still gliding', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  const at = (await page.getByRole('button', { name: 'How to check' }).boundingBox())!;
  await drop(page, [{ name: 'a.png' }]);
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('Save says that it did', async ({ page }) => {
  await open(page);
  await drop(page, [{ name: 'a.png' }]);
  const save = page.getByRole('button', { name: /^Saved? a\.png$/ });
  await save.click();
  await expect(save).toHaveText('Saved');
  await expect(save).toHaveText('Save', { timeout: 3000 });
});
