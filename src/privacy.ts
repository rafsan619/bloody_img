// Shuts the page off from the network once it has everything it needs.

// Nothing may be fetched, sent or loaded any more. What is left is what the work
// needs: pictures and workers made from data that is already here, and WebAssembly.
// (Without that last one, whether pictures work depends on whether the browser
// happens to reuse what it compiled before.) No policy can
// forbid going to another page, or WebRTC. The app does neither.
const LOCK = "default-src 'none'; script-src 'wasm-unsafe-eval'; connect-src 'none'; font-src 'none'; img-src blob:; worker-src blob:";
const PROBE_MS = 1000;

/**
 * Adds a second, stricter policy. A page can add rules but never take one away,
 * so this lasts until it is closed. Workers made from now on obey it as well.
 * Tells whether the browser really enforces it.
 */
export function lockNetwork(): Promise<boolean> {
  const answer = new Promise<boolean>((done) => {
    const heard = (e: SecurityPolicyViolationEvent) => { if (e.originalPolicy.includes("connect-src 'none'")) finish(true); };
    const finish = (locked: boolean) => {
      document.removeEventListener('securitypolicyviolation', heard);
      clearTimeout(timer);
      done(locked);
    };
    const timer = setTimeout(finish, PROBE_MS, false);
    document.addEventListener('securitypolicyviolation', heard);
  });
  const meta = document.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  meta.content = LOCK;
  document.head.append(meta);
  // An address with nothing behind it: even if this got through, nothing would be sent.
  fetch('data:,').catch(() => {});
  return answer;
}
