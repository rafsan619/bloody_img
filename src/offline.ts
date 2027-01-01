// Stores the page's own files, so that it opens without a connection.

/** `onUpdate` gets a function that switches to a new version, once one is ready. */
export async function keepOffline(onUpdate: (reload: () => void) => void): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const kept = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });

  const watch = (next: ServiceWorker | null) => {
    if (!next) return;
    const check = () => {
      // The very first version has nothing to replace.
      if (next.state !== 'installed' || !kept.active) return;
      onUpdate(() => {
        // Another tab may have switched already.
        if (next.state !== 'installed') return location.reload();
        next.addEventListener('statechange', () => { if (next.state === 'activated') location.reload(); });
        next.postMessage('use');
      });
    };
    next.addEventListener('statechange', check);
    check();
  };
  watch(kept.waiting);
  watch(kept.installing);
  kept.addEventListener('updatefound', () => watch(kept.installing));
}
