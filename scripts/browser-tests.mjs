// Runs the browser tests and, on GitHub, shows each failure on the run's page.
// Usage: node scripts/browser-tests.mjs chromium firefox webkit
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const browsers = process.argv.slice(2);
const run = spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--retries=1', '--reporter=list,json', ...browsers.map((b) => `--project=${b}`)], {
  stdio: 'inherit', env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: 'build/browser.json' },
});
const { stats, suites } = JSON.parse(readFileSync('build/browser.json', 'utf8'));
const clean = (s) => s.replace(/\u001b\[[0-9;]*m/g, '').replaceAll('%', '%25').replaceAll('\r', '').slice(0, 3800).replaceAll('\n', '%0A');
const all = [];
const walk = (suite, path) => {
  for (const spec of suite.specs ?? []) for (const t of spec.tests) {
    if (t.status !== 'unexpected' && t.status !== 'flaky') continue;
    const tries = t.results.filter((r) => r.errors?.length).map((r) => `after ${r.duration} ms: ${r.errors.map((e) => e.message).join('\n---\n').slice(0, 450)}`);
    all.push(`${t.status}: ${[...path, spec.title].join(' > ')}\n${tries.join('\n')}`);
  }
  for (const s of suite.suites ?? []) walk(s, [...path, s.title]);
};
for (const s of suites) walk(s, [s.title]);
// GitHub shows ten notes for each step, so several failures share one.
if (process.env.GITHUB_ACTIONS) for (let i = 0; i < all.length; i += 4) console.log(`::${run.status ? 'error' : 'warning'} title=${browsers.join(' and ')}, from ${i + 1} of ${all.length}::${clean(all.slice(i, i + 4).join('\n\n'))}`);
if (process.env.GITHUB_ACTIONS) console.log(`::notice title=${browsers.join(' and ')}::${stats.expected} passed, ${stats.unexpected} failed, ${stats.flaky} needed a second try, ${stats.skipped} skipped`);
process.exit(run.status ?? 1);
