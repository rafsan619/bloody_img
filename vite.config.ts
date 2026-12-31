import { defineConfig } from 'vite';

// The test page starts the screen with a pretend engine. It is built only for
// tests, so it can never end up on the real site.
const pages = ['index.html', ...(process.env.UI_TEST === '1' ? ['test/ui/screen.html'] : [])];

export default defineConfig({
  build: {
    target: 'es2022',
    // The security policy blocks data: addresses, so nothing may be inlined.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: { input: pages },
  },
  worker: { format: 'iife' },
});
