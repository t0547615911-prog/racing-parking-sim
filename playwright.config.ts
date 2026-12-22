import { defineConfig, devices } from '@playwright/test';

/**
 * QA-owned Playwright config (Agent 7).
 *
 * Env:
 *   E2E_BASE_URL   — app URL (default http://127.0.0.1:5173, the Vite dev server which proxies /api to :3001)
 *   E2E_NO_SERVER=1 — do not start `npm run dev` (use when the server is already running, or for
 *                     harness-only checks such as tests/e2e/webgl-sanity.spec.ts)
 *   E2E_SLOW=1     — opt in to slow tests (e.g. waiting for a race time-out)
 */
const baseURL = process.env.E2E_BASE_URL || 'http://127.0.0.1:5173';
const noServer = process.env.E2E_NO_SERVER === '1';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // Software WebGL (SwiftShader) on 2 vCPU is slow; level loads + Rapier WASM init take a while.
  timeout: 120_000,
  expect: { timeout: 15_000 },
  outputDir: 'artifacts/test-results',
  reporter: [
    ['list'],
    ['json', { outputFile: 'artifacts/test-results.json' }],
    ['html', { outputFolder: 'artifacts/playwright-report', open: 'never' }],
  ],
  use: {
    baseURL,
    viewport: { width: 1280, height: 720 },
    screenshot: 'only-on-failure',
    trace: 'off',
    video: 'off',
    actionTimeout: 15_000,
    navigationTimeout: 60_000,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 720 },
        launchOptions: {
          args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'],
        },
      },
    },
  ],
  webServer: noServer
    ? undefined
    : {
        command: 'npm run dev', // starts API :3001 + Vite :5173
        url: 'http://127.0.0.1:5173',
        reuseExistingServer: true,
        timeout: 120_000,
        stdout: 'pipe',
        stderr: 'pipe',
      },
});
