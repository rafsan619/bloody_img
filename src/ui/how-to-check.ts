// What "Your pictures stay on this device" means, and how anyone can test it.
import { el } from './dom.ts';

/** `locked`: the browser confirmed that this page can no longer connect to anything. */
export function openHowToCheck(locked: boolean, opener: HTMLElement): void {
  const close = el('button', { type: 'button', textContent: 'Close', className: 'solid' });
  const title = el('h2', { id: 'check-name', textContent: 'Your pictures stay on this device' });
  const dialog = el('dialog', { className: 'check', attrs: { 'aria-labelledby': title.id } },
    title,
    el('p', { textContent: "You don't have to take our word for it. Try this:" }),
    el('ol', {},
      el('li', { textContent: 'Let this page finish loading.' }),
      el('li', { textContent: 'Turn on airplane mode, or unplug from the internet.' }),
      el('li', { textContent: 'Drop your pictures. They still get smaller, because the work is done here and not on a server.' })),
    ...(locked ? [el('p', { textContent: 'Before it took any picture, this page also blocked itself from uploading, downloading or loading anything more. That lasts until you close it or load it again.' })] : []),
    el('p', { textContent: "What we can't control: browser extensions can see the pages you visit. If that worries you, use a private window, where most of them are off." }),
    el('p', { className: 'start' }, close, el('a', { href: 'licences.txt', target: '_blank', rel: 'noopener', textContent: 'Licences' })));
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => { dialog.remove(); opener.focus(); });
  document.body.append(dialog);
  dialog.showModal();
}
