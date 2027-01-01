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

/**
 * Makes a change to the page at once, and lets `box` glide from its old height
 * to its new one. Not a view transition: those pause the page while they get
 * ready, and a click in that moment is lost.
 */
export function rearrange(box: HTMLElement, change: () => void): void {
  const before = box.offsetHeight;
  change();
  const after = box.offsetHeight;
  if (calm.matches || before === after) return;
  const [from, to] = [before, after].map((h) => ({ height: `${h}px`, overflow: 'hidden' }));
  box.animate([from!, to!], { duration: 300, easing: 'cubic-bezier(.2, .8, .3, 1)' });
  box.firstElementChild?.animate([{ opacity: 0.2 }, {}], { duration: 300 });
}
