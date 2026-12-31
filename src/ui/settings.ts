// Quality, format and longest side. One form, which app.ts puts beside the
// list on wide screens and in a dialog on narrow ones.
import type { Settings } from '../engine/types.ts';
import { el } from './dom.ts';

const FORMATS: [Settings['format'], string][] = [
  ['same', 'Same as now'],
  ['jpeg', 'JPEG, for photos'],
  ['png', 'PNG, for screenshots'],
  ['webp', 'WebP, for websites'],
];
const SIDES = [3840, 2560, 1920, 1280, 800];

export const sameSettings = (a: Settings, b: Settings) =>
  a.format === b.format && a.quality === b.quality && a.maxEdge === b.maxEdge;

export function createSettings(onChange: (s: Settings) => void): { form: HTMLElement; current(): Settings } {
  const quality = el('input', { type: 'range', id: 'quality', min: '1', max: '100', value: '80' });
  const shown = el('output', { htmlFor: 'quality' as never, textContent: '80' });
  const format = el('select', { id: 'format' }, ...FORMATS.map(([value, text]) => el('option', { value, textContent: text })));
  const side = el('select', { id: 'side' },
    el('option', { value: '', textContent: 'Original' }),
    ...SIDES.map((n) => el('option', { value: String(n), textContent: `${n.toLocaleString('en')} pixels` })));

  const current = (): Settings => ({
    format: format.value as Settings['format'],
    quality: quality.valueAsNumber,
    maxEdge: side.value ? Number(side.value) : null,
  });
  const changed = () => { shown.textContent = quality.value; onChange(current()); };
  quality.addEventListener('input', changed);
  format.addEventListener('change', changed);
  side.addEventListener('change', changed);

  const form = el('div', { className: 'settings' },
    el('div', { className: 'field' },
      el('div', { className: 'field-top' }, el('label', { htmlFor: 'quality', textContent: 'Quality' }), shown),
      quality,
      el('div', { className: 'ends', attrs: { 'aria-hidden': 'true' } }, el('span', { textContent: 'Smaller file' }), el('span', { textContent: 'Finer picture' }))),
    el('div', { className: 'field' }, el('label', { htmlFor: 'format', textContent: 'Format' }), format),
    el('div', { className: 'field' }, el('label', { htmlFor: 'side', textContent: 'Longest side' }), side));
  return { form, current };
}
