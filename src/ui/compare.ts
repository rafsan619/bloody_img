// Before and after, one on top of the other. The original lies on top and is
// cut off at the divider, so moving the divider uncovers the new picture.
import { formatSize, widthFor } from './copy.ts';
import { el } from './dom.ts';

/** The least width and height a picture is drawn at in Fit, so it can be seen. */
const LEAST = 32;

export function openCompare(before: Blob, after: Blob, name: string, opener: HTMLElement): void {
  const urls = [URL.createObjectURL(before), URL.createObjectURL(after)];
  const original = el('img', { className: 'original', alt: 'Original', src: urls[0]!, draggable: false });
  const result = el('img', { className: 'result', alt: 'New', src: urls[1]!, draggable: false });
  const line = el('div', { className: 'line' });
  const pair = el('div', { className: 'pair', hidden: true }, result, original, line);
  const stage = el('div', { className: 'stage', attrs: { role: 'group', 'aria-label': 'Picture' } }, pair);

  const slider = el('input', { type: 'range', min: '0', max: '100', value: '50', autofocus: true, attrs: { 'aria-label': 'Show original' } });
  const fit = el('button', { type: 'button', textContent: 'Fit' });
  const full = el('button', { type: 'button', textContent: '100%' });
  const close = el('button', { type: 'button', textContent: 'Close', className: 'solid' });

  const size = (text: string, blob: Blob, className: string) => el('p', { className }, text, el('span', { className: 'figure', textContent: formatSize(blob.size) }));
  const newSize = size('New', after, 'new-size');
  (newSize.lastChild as HTMLElement).style.setProperty('--width', `${widthFor(before.size, after.size)}%`);

  const title = el('h2', { id: 'compare-name', textContent: name });
  const dialog = el('dialog', { className: 'compare', attrs: { 'aria-labelledby': title.id } },
    el('div', { className: 'compare-head' }, title, el('div', { className: 'zoom', attrs: { role: 'group', 'aria-label': 'Size on screen' } }, fit, full), close),
    stage,
    el('div', { className: 'compare-foot' }, size('Original', before, 'old-size'), slider, newSize));

  let fitted = true;

  /** The part of the picture that can be seen, as left and right screen edges. */
  function seen(): [left: number, right: number] {
    const picture = pair.getBoundingClientRect();
    const left = stage.getBoundingClientRect().left + stage.clientLeft;
    return [Math.max(picture.left, left), Math.min(picture.right, left + stage.clientWidth)];
  }

  // The divider follows what can be seen, so it never scrolls out of view.
  function placeDivider(at = slider.valueAsNumber): void {
    const { left: start, width } = pair.getBoundingClientRect();
    const [left, right] = seen();
    const cut = left - start + ((right - left) * at) / 100;
    original.style.clipPath = `inset(0 ${width - cut}px 0 0)`;
    line.style.left = `${cut}px`;
  }

  // Both pictures fill the same box, sized from the original. A result with
  // fewer pixels is stretched over it, so every detail stays in the same place.
  function layOut(): void {
    const { naturalWidth: w, naturalHeight: h } = original;
    if (!w || !h) return;
    pair.hidden = false;
    stage.classList.toggle('fitted', fitted);
    if (fitted) stage.removeAttribute('tabindex');
    else stage.tabIndex = 0;   // so arrow keys can scroll it
    fit.setAttribute('aria-pressed', String(fitted));
    full.setAttribute('aria-pressed', String(!fitted));
    // Fit enlarges only pictures too tiny to see. One far longer than it is wide
    // is drawn wider than it should be: a hair's breadth would show nothing.
    const scale = fitted ? Math.min(Math.max(1, LEAST / Math.min(w, h)), stage.clientWidth / w, stage.clientHeight / h) : 1;
    const least = fitted ? LEAST : 0;
    pair.style.width = `${Math.max(least, w * scale)}px`;
    pair.style.height = `${Math.max(least, h * scale)}px`;
    placeDivider();
    if (first) sweep();
    first = false;
  }

  /** Opens with the divider moving in from the side, which shows what it is for. */
  let first = true;
  function sweep(): void {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    placeDivider(96);
    pair.getBoundingClientRect();   // so the browser starts from there
    pair.classList.add('sweep');
    placeDivider();
    setTimeout(() => pair.classList.remove('sweep'), 650);
  }

  original.addEventListener('load', layOut);
  for (const img of [original, result]) {
    img.addEventListener('error', () => stage.replaceChildren(el('p', { className: 'notice', textContent: "This browser can't show this picture. You can still save it." })));
  }
  slider.addEventListener('input', () => { pair.classList.remove('sweep'); placeDivider(); });
  stage.addEventListener('scroll', () => placeDivider());
  fit.addEventListener('click', () => { fitted = true; layOut(); });
  full.addEventListener('click', () => { fitted = false; layOut(); });

  // Dragging on the picture works too. At 100% a finger scrolls instead.
  const follow = (e: PointerEvent) => {
    const [left, right] = seen();
    slider.value = String(Math.round((100 * (e.clientX - left)) / (right - left)));
    placeDivider();
  };
  pair.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (!fitted && e.pointerType !== 'mouse')) return;
    pair.classList.remove('sweep');
    pair.setPointerCapture(e.pointerId);
    follow(e);
  });
  pair.addEventListener('pointermove', (e) => { if (pair.hasPointerCapture(e.pointerId)) follow(e); });

  const resized = new ResizeObserver(layOut);
  resized.observe(stage);

  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    resized.disconnect();
    dialog.remove();
    for (const url of urls) URL.revokeObjectURL(url);
    opener.focus();
  });

  document.body.append(dialog);
  dialog.showModal();
}
