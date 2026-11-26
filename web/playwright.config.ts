import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://127.0.0.1:8080',
    viewport: { width: 390, height: 844 }, // Mobile field viewport (iPhone 14)
    trace: 'on-first-retry',
  },
  reporter: [['list']],
});
