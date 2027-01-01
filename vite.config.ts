import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { writeServiceWorker } from './scripts/sw-files.mjs';

// The test page starts the screen with a pretend engine. It is built only for
// tests, so it can never end up on the real site.
const pages = ['index.html', ...(process.env.UI_TEST === '1' ? ['test/ui/screen.html'] : [])];

/** Everything the site is made from has to travel with its licence. */
function licences(): string {
  const fonts = [['Anybody', 'anybody'], ['Atkinson Hyperlegible Next', 'atkinson-hyperlegible-next']] as const;
  return [
    readFileSync('THIRD-PARTY-NOTICES.md', 'utf8'),
    `## Blood\n\n${readFileSync('vendor/image/LICENSE', 'utf8')}`,
    ...fonts.map(([name, folder]) => `## ${name} (font)\n\n${readFileSync(`node_modules/@fontsource-variable/${folder}/LICENSE`, 'utf8')}`),
  ].join('\n\n');
}

/**
 * Puts the security policy into the page too, for hosts that can't send
 * headers. Only when building: the development server needs inline styles.
 */
function privacy(): Plugin {
  const policy = readFileSync('public/_headers', 'utf8').match(/Content-Security-Policy: (.*)/)![1]!
    .replace(/;\s*frame-ancestors [^;]*/, '');   // only allowed as a header
  return {
    name: 'bloodpix-privacy',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (_, { filename }) => (filename.endsWith('/screen.html') ? [] : [
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' },
      ]),
    },
    closeBundle() {
      writeFileSync('dist/licences.txt', licences());
      copyFileSync('docs/images/social.png', 'dist/social.png');   // for links that are shared
      writeServiceWorker('dist');
    },
  };
}

export default defineConfig({
  base: './',   // so it also works in a subfolder
  plugins: [privacy()],
  build: {
    target: 'es2022',
    // The security policy blocks data: addresses, so nothing may be inlined.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: { input: pages },
  },
  worker: { format: 'iife' },
});
