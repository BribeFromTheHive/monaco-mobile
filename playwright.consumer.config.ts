import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/consumer',
  projects: [
    { name: 'consumer-webkit', use: { ...devices['iPhone 13'], baseURL: 'http://127.0.0.1:4180' } },
    { name: 'consumer-chromium', use: { ...devices['Pixel 7'], baseURL: 'http://127.0.0.1:4180' } },
  ],
  webServer: { command: 'npx vite --config tests/consumer/vite.config.ts --host 127.0.0.1 --port 4180',
    url: 'http://127.0.0.1:4180', reuseExistingServer: !process.env.CI, timeout: 60_000 },
});
