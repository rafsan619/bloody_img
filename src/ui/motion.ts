// The page's few movements. Everything here is skipped for people who asked
// their system for less motion, and nothing ever waits for a movement to end.

const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** Only the first few rows of a batch move in: nobody sees the rest arrive. */
const FEW = 10;

/** The name does what the app does: squeezes together, and springs back. */
export function squeezeName(mark: HTMLElement): void {
  if (calm.matches) return;
  [...mark.children].forEach((letter, i) => letter.animate(
    [{ offset: 0.35, fontStretch: '50%' }],
    { duration: 700, delay: i * 18, easing: 'cubic-bezier(.3, 1.3, .4, 1)' }));
}

/** Slides laid on the table, one after the other. */
export function arrive(rows: HTMLElement[]): void {
  if (calm.matches) return;
  rows.slice(0, FEW).forEach((row, i) => row.animate(
    [{ opacity: 0, transform: 'translateY(.75rem) rotate(-.5deg)' }, {}],
    { duration: 320, delay: i * 30, fill: 'backwards', easing: 'cubic-bezier(.2, .8, .3, 1)' }));
}

/** Changes the page's layout. A `big` change glides, where the browser can do that. */
export function rearrange(big: boolean, change: () => void): void {
  if (!big || calm.matches || !document.startViewTransition || document.hidden) return change();
  // Skipped when another one starts. The change itself is made all the same.
  const { ready, finished } = document.startViewTransition(change);
  for (const end of [ready, finished]) end.catch(() => {});
}
