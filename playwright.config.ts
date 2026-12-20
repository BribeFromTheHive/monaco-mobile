import { defineConfig, devices } from '@playwright/test';
const publishedDemoUrl = process.env.MONACO_MOBILE_DEMO_URL;
export default defineConfig({
  testDir: './tests',
  testIgnore: ['tests/consumer/**'],
  trace: 'retain-on-failure',
  screenshot: 'only-on-failure',
  maxFailures: 1,
  projects: [
    { name: 'iPhone 13 (WebKit)', use: { ...devices['iPhone 13'], baseURL: publishedDemoUrl ?? 'http://127.0.0.1:4179' } },
    { name: 'Pixel 7 (Chromium)', use: { ...devices['Pixel 7'], baseURL: publishedDemoUrl ?? 'http://127.0.0.1:4179' } },
    { name: 'iPhone-sized Firefox', use: { ...devices['iPhone 13'], isMobile: false, browserName: 'firefox', baseURL: publishedDemoUrl ?? 'http://127.0.0.1:4179' } },
  ],
  ...(publishedDemoUrl ? {} : { webServer: { command: 'npx vite --config demo/vite.config.ts --host 127.0.0.1 --port 4179', url: 'http://127.0.0.1:4179', reuseExistingServer: !process.env.CI, timeout: 60_000 } }),
});
