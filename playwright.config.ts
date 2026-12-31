import { defineConfig, devices } from '@playwright/test';

// Tests run against built files, never the development server: its inline
// styles would be blocked by the page's security policy.
export default defineConfig({
  testMatch: ['test/ui/**/*.spec.ts', 'test/e2e/**/*.spec.ts'],
  use: { baseURL: 'http://localhost:4173' },
  webServer: { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: true },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
