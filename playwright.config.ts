import { defineConfig, devices } from '@playwright/test';

// Tests run against built files, never the development server: its inline
// styles would be blocked by the page's security policy.
export default defineConfig({
  testMatch: ['test/ui/**/*.spec.ts', 'test/e2e/**/*.spec.ts'],
  // Stored files would answer in place of the ones a test serves.
  // And tests that measure things would catch them halfway. Those about motion, and
  // the whole flow from drop to download, switch it back on.
  use: { baseURL: 'http://localhost:4173', serviceWorkers: 'block', contextOptions: { reducedMotion: 'reduce' } },
  webServer: { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: true },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
