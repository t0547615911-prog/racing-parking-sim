/**
 * Shared e2e helpers (QA-owned).
 *
 * Import `test` and `expect` from here (not from @playwright/test) to get the auto `errors` fixture,
 * which records uncaught page errors + console errors for every test and attaches them to the report.
 */
import { test as base, expect, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Types mirrored from client/src/game/types.ts (kept local so the e2e suite does not depend on the client tsconfig).
export interface Vec3 { x: number; y: number; z: number }
export interface VehicleState {
  position: Vec3; rotationY: number; velocity: Vec3; forwardSpeed: number; speedKmh: number;
  gear: string; rpm: number; steering: number; throttle: number; brake: number; handbrake: boolean; wheelsOnGround: number;
}
export interface ParkingSnapshot { inSpot: boolean; aligned: boolean; stopped: boolean; distance: number; angleError: number; holdProgress: number }
export interface ObjectiveSnapshot {
  status: 'ready' | 'running' | 'completed' | 'failed'; elapsed: number; timeLeft: number | null;
  checkpointIndex: number; checkpointCount: number; lap: number; laps: number; parking?: ParkingSnapshot;
  collisions: number; score: number; message: string; failReason?: string;
}
export interface DebugInfo { fps: number; frameMs: number; bodies: number; colliders: number; drawCalls: number; triangles: number; physicsDebug: boolean }
export interface GameSnapshot { vehicle: VehicleState; objective: ObjectiveSnapshot; debug: DebugInfo }

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SCREENSHOT_DIR = path.join(ROOT, 'artifacts', 'screenshots');

export interface CatalogEntry { id: number; slug: string; name: string; type: 'race' | 'parking'; difficulty: string; completionCriteria: string }
export const LEVELS: CatalogEntry[] = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared', 'levelCatalog.json'), 'utf8'));

// ---------------------------------------------------------------------------
// Error collection fixture
// ---------------------------------------------------------------------------
export interface ErrorLog { pageErrors: string[]; consoleErrors: string[] }

/** Console errors that are environment noise, not app bugs. */
const BENIGN_CONSOLE = [
  /favicon\.ico/i,
  /GPU stall due to ReadPixels/i,
  /WebGL: too many errors/i,
  /Automatic fallback to software WebGL has been deprecated/i,
  /swiftshader/i,
  /\[\.WebGL-[0-9a-fx]+\]/i, // chromium GL driver chatter
  /Download the React DevTools/i,
];

export function relevantConsoleErrors(log: ErrorLog): string[] {
  return log.consoleErrors.filter((m) => !BENIGN_CONSOLE.some((re) => re.test(m)));
}

export const test = base.extend<{ errors: ErrorLog }>({
  errors: [
    async ({ page }, use, testInfo) => {
      const log: ErrorLog = { pageErrors: [], consoleErrors: [] };
      page.on('pageerror', (e) => log.pageErrors.push(e?.stack || String(e)));
      page.on('console', (m) => {
        if (m.type() === 'error') log.consoleErrors.push(m.text());
      });
      await use(log);
      if (log.pageErrors.length || log.consoleErrors.length) {
        await testInfo.attach('browser-errors.json', {
          body: JSON.stringify(log, null, 2),
          contentType: 'application/json',
        });
      }
    },
    { auto: true },
  ],
});
export { expect };

/** Hard-assert no uncaught exceptions in the page. */
export function expectNoPageErrors(errors: ErrorLog) {
  expect(errors.pageErrors, `uncaught page errors:\n${errors.pageErrors.join('\n---\n')}`).toEqual([]);
}

/** Soft-assert no non-benign console.error output (reported as failure, test continues). */
export function softNoConsoleErrors(errors: ErrorLog) {
  const rel = relevantConsoleErrors(errors);
  expect.soft(rel, `console errors:\n${rel.join('\n---\n')}`).toEqual([]);
}

// ---------------------------------------------------------------------------
// Game helpers
// ---------------------------------------------------------------------------
export async function snapshot(page: Page): Promise<GameSnapshot | null> {
  return page.evaluate(() => {
    const rps = (window as any).__RPS__;
    if (!rps || typeof rps.getSnapshot !== 'function') return null;
    const s = rps.getSnapshot();
    return s ? JSON.parse(JSON.stringify(s)) : null;
  });
}

/** Snapshot that must exist (dev mode only). */
export async function snap(page: Page): Promise<GameSnapshot> {
  const s = await snapshot(page);
  if (!s) throw new Error('window.__RPS__.getSnapshot() returned nothing (dev mode not active or game not loaded)');
  return s;
}

export async function waitForStatus(page: Page, status: ObjectiveSnapshot['status'], timeout = 60_000) {
  await expect
    .poll(async () => (await snapshot(page))?.objective.status ?? 'no-snapshot', {
      message: `objective.status should become '${status}'`,
      timeout,
      intervals: [250],
    })
    .toBe(status);
}

/** Drop keyboard focus from any button (Space/Enter on a focused button would click it). */
export async function blurActive(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
}

export interface StartOptions { dev?: boolean; waitRunning?: boolean }

/**
 * Main menu → Level Select → btn-start-level-{id} → HUD visible → countdown finished.
 * In dev mode the countdown is detected via objective.status === 'running'; otherwise a fixed wait.
 */
export async function startLevel(page: Page, id: number, opts: StartOptions = {}) {
  const dev = opts.dev ?? false;
  await page.goto(dev ? '/?dev=1' : '/');
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('btn-level-select').click();
  await expect(page.getByTestId('level-select')).toBeVisible();
  const btn = page.getByTestId(`btn-start-level-${id}`);
  await expect(btn).toBeEnabled();
  await btn.click();
  await expect(page.getByTestId('hud')).toBeVisible({ timeout: 90_000 });
  await blurActive(page);
  if (opts.waitRunning === false) return;
  const hasRps = await page.evaluate(() => !!(window as any).__RPS__);
  if (dev && hasRps) {
    await waitForStatus(page, 'running', 60_000);
  } else {
    await page.waitForTimeout(3_500);
  }
}

export async function holdKey(page: Page, key: string, ms: number) {
  await page.keyboard.down(key);
  try {
    await page.waitForTimeout(ms);
  } finally {
    await page.keyboard.up(key);
  }
}

/** Hold keys until `predicate(snapshot)` is true (or timeout), then release. Returns last snapshot. */
export async function holdKeysUntil(
  page: Page,
  keys: string[],
  predicate: (s: GameSnapshot) => boolean,
  opts: { timeout?: number; minMs?: number; message?: string } = {},
): Promise<GameSnapshot> {
  const timeout = opts.timeout ?? 20_000;
  const t0 = Date.now();
  for (const k of keys) await page.keyboard.down(k);
  let last: GameSnapshot | null = null;
  try {
    while (true) {
      last = await snapshot(page);
      const elapsed = Date.now() - t0;
      if (last && predicate(last) && elapsed >= (opts.minMs ?? 0)) return last;
      if (elapsed > timeout) {
        throw new Error(`${opts.message ?? 'holdKeysUntil'}: condition not met within ${timeout} ms; last snapshot vehicle=${JSON.stringify(last?.vehicle)}`);
      }
      await page.waitForTimeout(100);
    }
  } finally {
    for (const k of [...keys].reverse()) await page.keyboard.up(k);
  }
}

/** Wait until the car is (nearly) stopped. */
export async function waitStopped(page: Page, timeout = 20_000) {
  await expect
    .poll(async () => Math.abs((await snap(page)).vehicle.forwardSpeed), { timeout, intervals: [200], message: 'vehicle should come to rest' })
    .toBeLessThan(0.3);
}

export async function shot(page: Page, name: string) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const file = path.join(SCREENSHOT_DIR, `${name}.png`);
  await page.screenshot({ path: file });
  return file;
}

export function dist2D(a: Vec3, b: Vec3) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Signed smallest angle difference b - a in (-PI, PI]. */
export function angleDelta(a: number, b: number) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

export function parseNum(text: string | null | undefined): number {
  const m = (text ?? '').replace(',', '.').match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : NaN;
}

export function annotate(testInfo: TestInfo, type: string, description: string) {
  testInfo.annotations.push({ type, description });
}

export const pad2 = (n: number) => String(n).padStart(2, '0');
