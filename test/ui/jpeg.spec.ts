// "Save as JPEG", offered for a PNG that is really a photo.
import { expect, test, type Page } from '@playwright/test';
import { drop, open, row } from './helpers.ts';

const photo = { notes: ['looks-like-photo' as const], after: 0.6 };
const button = (page: Page, text: string, name = 'dog.png') => page.getByRole('button', { name: `${text} ${name}`, exact: true });
const calls = (page: Page) => page.evaluate(() => {
  const { added, reruns, cancelled } = window.bloodpix.engine;
  return { added, reruns, cancelled };
});
const settle = (page: Page) => page.waitForTimeout(500);

/** The names of everything saved from now on. */
function downloads(page: Page): string[] {
  const names: string[] = [];
  page.on('download', (d) => names.push(d.suggestedFilename()));
  return names;
}

async function start(page: Page): Promise<string[]> {
  await open(page);
  await drop(page, [{ name: 'chart.png' }, { name: 'dog.png', plan: photo }]);
  await expect(button(page, 'Save as JPEG')).toBeVisible();
  return downloads(page);
}

test('one click changes that picture only, and saves it', async ({ page }) => {
  const names = await start(page);
  await expect(button(page, 'Save as JPEG', 'chart.png')).toBeHidden();
  await button(page, 'Save as JPEG').click();
  await expect.poll(() => names).toEqual(['dog-small.jpg']);
  await expect(row(page, 'dog.png').locator('.status')).toHaveText('Changed to JPEG.');
  await expect(button(page, 'Saved')).toHaveText('Saved');
  await expect(button(page, 'Save as JPEG')).toBeHidden();
  const { added, reruns } = await calls(page);
  expect(added.map((a) => [a.name, a.settings.format])).toEqual([['chart.png', 'same'], ['dog.png', 'same'], ['dog.png', 'jpeg']]);
  expect(reruns).toEqual([]);
});

test('on a small phone, there and back', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await open(page, '?phone=1');
  await drop(page, [{ name: 'chart.png' }, { name: 'dog.png', plan: photo }]);
  await expect(page.getByRole('button', { name: 'Save all as zip' })).toBeEnabled();
  const names = downloads(page);
  await button(page, 'Save as JPEG').click();
  await expect(button(page, 'Back to PNG')).toBeVisible();
  await expect.poll(() => names).toEqual(['dog-small.jpg']);
  await button(page, 'Back to PNG').click();
  await expect(button(page, 'Save as JPEG')).toBeVisible();
});

test('far down a list on a small phone, every click counts', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await open(page, '?phone=1');
  await drop(page, [...Array.from({ length: 9 }, (_, i) => ({ name: `${i}.png`, plan: i % 2 ? {} : photo })), { name: 'dog.png', plan: photo }, { name: 'last.png' }]);
  await expect(page.getByRole('button', { name: 'Save all as zip' })).toBeEnabled();
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => scrollTo(0, 0));
    await button(page, 'Save as JPEG').click();
    await expect(button(page, 'Back to PNG')).toBeVisible();
    await button(page, 'Back to PNG').click();
    await expect(button(page, 'Save as JPEG')).toBeVisible();
  }
});

test('Back to PNG is instant', async ({ page }) => {
  const names = await start(page);
  const before = await row(page, 'dog.png').locator('.after').textContent();
  await button(page, 'Save as JPEG').click();
  await expect.poll(() => names).toHaveLength(1);
  await button(page, 'Back to PNG').click();
  await expect(button(page, 'Save as JPEG')).toBeVisible();
  await expect(row(page, 'dog.png').locator('.after')).toHaveText(before!);
  expect((await calls(page)).added).toHaveLength(3);
  await button(page, 'Save').click();
  await expect.poll(() => names).toEqual(['dog-small.jpg', 'dog-small.png']);
});

test('a new quality keeps it a JPEG, and does not save it again', async ({ page }) => {
  const names = await start(page);
  await button(page, 'Save as JPEG').click();
  await expect.poll(() => names).toHaveLength(1);
  await page.getByLabel('Quality').fill('60');
  await expect.poll(async () => (await calls(page)).reruns).toEqual([
    { names: ['chart.png'], settings: { format: 'same', quality: 60, maxEdge: null } },
    { names: ['dog.png'], settings: { format: 'jpeg', quality: 60, maxEdge: null } }]);
  await expect(row(page, 'dog.png').locator('.status')).toHaveText('Changed to JPEG.');
  await settle(page);
  expect(names).toHaveLength(1);
  // The PNG from before was for another quality, so this one is made again.
  await button(page, 'Back to PNG').click();
  await expect(button(page, 'Save as JPEG')).toBeVisible();
  expect((await calls(page)).added.at(-1)).toEqual({ name: 'dog.png', settings: { format: 'same', quality: 60, maxEdge: null } });
});

test('choosing a format for all of them includes this one', async ({ page }) => {
  await start(page);
  await button(page, 'Save as JPEG').click();
  await expect(button(page, 'Back to PNG')).toBeVisible();
  await page.getByLabel('Format').selectOption('webp');
  await expect.poll(async () => (await calls(page)).reruns).toEqual([{ names: ['chart.png', 'dog.png'], settings: { format: 'webp', quality: 80, maxEdge: null } }]);
  await expect(button(page, 'Save')).toBeVisible();
  await expect(button(page, 'Back to PNG')).toBeHidden();
});

test('moving a setting away and back while it runs still saves it, once', async ({ page }) => {
  const names = await start(page);
  await page.evaluate(() => { window.bloodpix.engine.plans['dog.png']!.hold = 'saving'; });
  await button(page, 'Save as JPEG').click();
  await expect(row(page, 'dog.png').locator('.status')).toHaveText('Saving');
  await page.evaluate(() => {
    const quality = document.querySelector<HTMLInputElement>('#quality')!;
    const to = (v: string) => { quality.value = v; quality.dispatchEvent(new Event('input')); };
    to('50');
    window.bloodpix.engine.release('dog.png');
    setTimeout(() => to('80'), 150);   // its JPEG is ready by now, for 80
  });
  await expect.poll(() => names).toEqual(['dog-small.jpg']);
  await settle(page);
  expect(names).toHaveLength(1);
});

test('Cancel, or a second click, never loses the PNG', async ({ page }) => {
  const names = await start(page);
  await page.evaluate(() => { window.bloodpix.engine.plans['dog.png']!.hold = 'saving'; });
  await button(page, 'Save as JPEG').dblclick();
  await expect(row(page, 'dog.png').locator('.status')).toHaveText('Saving');
  expect((await calls(page)).cancelled).toEqual([]);
  await button(page, 'Cancel').click();
  await expect(button(page, 'Save as JPEG')).toBeVisible();
  await expect(button(page, 'Save')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save all as zip' })).toBeEnabled();
  await settle(page);
  expect(names).toEqual([]);
});

test('when it fails, trying again saves it, and the PNG can still be had', async ({ page }) => {
  const names = await start(page);
  await page.evaluate(() => { window.bloodpix.engine.plans['dog.png']!.fail = 'crashed'; });
  await button(page, 'Save as JPEG').click();
  await expect(row(page, 'dog.png').locator('.status')).toHaveText("Couldn't finish this one. Try it again on its own.");
  await expect(button(page, 'Back to PNG')).toBeVisible();
  await page.evaluate(() => { delete window.bloodpix.engine.plans['dog.png']!.fail; });
  await button(page, 'Try again').click();
  await expect.poll(() => names).toEqual(['dog-small.jpg']);
  await button(page, 'Back to PNG').click();
  await expect(button(page, 'Save as JPEG')).toBeVisible();
});

test('from the keyboard, focus stays in the row', async ({ page }) => {
  const names = await start(page);
  await button(page, 'Save as JPEG').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => names).toHaveLength(1);
  expect(await page.evaluate(() => document.activeElement?.closest('.row')?.textContent)).toContain('dog.png');
});
