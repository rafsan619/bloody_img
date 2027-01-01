// Runs the browser tests and, on GitHub, shows each failure on the run's page.
// Usage: node scripts/browser-tests.mjs chromium firefox webkit
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const browsers = process.argv.slice(2);
const run = spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--retries=1', '--reporter=list,json', ...browsers.map((b) => `--project=${b}`)], {
  stdio: 'inherit', env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: 'build/browser.json' },
});
const { stats, suites } = JSON.parse(readFileSync('build/browser.json', 'utf8'));
const clean = (s) => s.replace(/\u001b\[[0-9;]*m/g, '').replaceAll('%', '%25').replaceAll('\r', '').slice(0, 900).replaceAll('\n', '%0A');
let shown = 0;
const walk = (suite, path) => {
  for (const spec of suite.specs ?? []) for (const t of spec.tests) {
    if (t.status !== 'unexpected' && t.status !== 'flaky') continue;
    const error = (t.results.findLast((r) => r.errors?.length)?.errors ?? []).map((e) => e.message).join('\n---\n');
    if (process.env.GITHUB_ACTIONS && shown++ < 9) console.log(`::${t.status === 'flaky' ? 'warning' : 'error'} title=${t.projectName} ${t.status}::${clean(`${[...path, spec.title].join(' > ')}\n${error}`)}`);
  }
  for (const s of suite.suites ?? []) walk(s, [...path, s.title]);
};
for (const s of suites) walk(s, [s.title]);
if (process.env.GITHUB_ACTIONS) console.log(`::notice title=${browsers.join(' and ')}::${stats.expected} passed, ${stats.unexpected} failed, ${stats.flaky} needed a second try, ${stats.skipped} skipped`);
process.exit(run.status ?? 1);
