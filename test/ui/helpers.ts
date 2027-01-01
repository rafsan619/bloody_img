import { expect, type Page } from '@playwright/test';
import type { Plan } from '../../src/ui/fake-engine.ts';

export type Drop = { name: string; size?: number; plan?: Plan };

const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

export async function open(page: Page, query = ''): Promise<void> {
  await page.goto(`/test/ui/screen.html${query}`);
  await expect(page.locator('.app.ready')).toBeVisible();
}

/** Drops made-up files on the page. Each is a tiny real PNG, padded to `size`. */
export async function drop(page: Page, files: Drop[]): Promise<void> {
  const data = await page.evaluateHandle(({ files, png }) => {
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    for (const f of files) {
      if (f.plan) window.bloodpix.engine.plans[f.name] = f.plan;
      const all = new Uint8Array(f.size ?? 10_000);
      all.set(bytes);
      dt.items.add(new File([all], f.name, { type: 'image/png' }));
    }
    return dt;
  }, { files, png: TINY_PNG });
  await page.dispatchEvent('.drop', 'drop', { dataTransfer: data });
}

/**
 * Everything a screen reader can reach right now, as the browser reports it.
 * While a modal dialog is open, that is only what is inside the dialog.
 */
export async function heard(page: Page): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  await cdp.detach();
  return nodes.filter((n) => !n.ignored).map((n) => String(n.name?.value ?? ''));
}

/** Safari's Tab skips buttons unless Option is held, or a setting is changed. */
export const tabKey = (browserName: string) => (browserName === 'webkit' ? 'Alt+Tab' : 'Tab');

export const row = (page: Page, name: string) => page.getByRole('listitem').filter({ hasText: name });
