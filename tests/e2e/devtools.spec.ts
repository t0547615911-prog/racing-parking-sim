/** @devtools — dev panel gating and every dev control. */
import { test, expect, startLevel, snap, holdKeysUntil, blurActive, dist2D, parseNum, expectNoPageErrors, shot } from './helpers';
import type { Page } from '@playwright/test';

/** No test id exposes the current level id, so identify a level by observable state. */
async function levelSignature(page: Page): Promise<string> {
  const attr = await page.evaluate(() => {
    const el = document.querySelector('[data-level-id]');
    return el ? el.getAttribute('data-level-id') : null;
  });
  if (attr) return `id:${attr}`;
  const obj = (await page.getByTestId('hud-objective').textContent().catch(() => '')) ?? '';
  const s = await snap(page);
  return [obj.trim(), s.objective.checkpointCount, s.objective.laps, s.objective.parking ? 'P' : 'R'].join('|');
}

test.describe('@devtools', () => {
  test('no dev panel or __RPS__ without ?dev=1', async ({ page, errors }) => {
    await page.goto('/');
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('dev-panel')).toHaveCount(0);
    await startLevel(page, 1, { dev: false });
    await expect(page.getByTestId('dev-panel')).toHaveCount(0);
    await expect(page.locator('[data-testid^="dev-"]')).toHaveCount(0);
    expect(await page.evaluate(() => typeof (window as any).__RPS__)).toBe('undefined');
    expectNoPageErrors(errors);
  });

  test('dev panel visible with live coords / speed / fps', async ({ page, errors }) => {
    await startLevel(page, 1, { dev: true });
    await expect(page.getByTestId('dev-panel')).toBeVisible();
    await expect(page.getByTestId('dev-coords')).toHaveText(/-?\d/);
    await expect(page.getByTestId('dev-speed')).toHaveText(/\d/);
    await expect.poll(async () => parseNum(await page.getByTestId('dev-fps').textContent()), { timeout: 15_000 }).toBeGreaterThan(0);
    await shot(page, 'devtools-panel');
    expectNoPageErrors(errors);
  });

  test('physics debug toggle works without errors', async ({ page, errors }) => {
    await startLevel(page, 1, { dev: true });
    const before = (await snap(page)).debug.physicsDebug;
    await page.getByTestId('dev-toggle-physics-debug').click();
    await expect.poll(async () => (await snap(page)).debug.physicsDebug).toBe(!before);
    await page.waitForTimeout(1_000); // render a few frames with debug lines
    await shot(page, 'devtools-physics-debug');
    await page.getByTestId('dev-toggle-physics-debug').click();
    await expect.poll(async () => (await snap(page)).debug.physicsDebug).toBe(before);
    expectNoPageErrors(errors);
  });

  test('next / prev level switch levels', async ({ page, errors }) => {
    await startLevel(page, 1, { dev: true });
    const sig1 = await levelSignature(page);
    await page.getByTestId('dev-next-level').click();
    await expect(page.getByTestId('hud')).toBeVisible({ timeout: 90_000 });
    await expect.poll(() => levelSignature(page).catch(() => sig1), { timeout: 60_000, message: 'level should change after dev-next-level' }).not.toBe(sig1);
    const sig2 = await levelSignature(page);
    await page.getByTestId('dev-prev-level').click();
    await expect.poll(() => levelSignature(page).catch(() => sig2), { timeout: 60_000, message: 'level should change back after dev-prev-level' }).toBe(sig1);
    expectNoPageErrors(errors);
  });

  test('reset vehicle and reset level', async ({ page, errors }) => {
    await startLevel(page, 1, { dev: true });
    const start = (await snap(page)).vehicle.position;
    await holdKeysUntil(page, ['KeyW'], (s) => dist2D(start, s.vehicle.position) > 6, { timeout: 25_000, message: 'drive away' });

    await page.getByTestId('dev-reset-vehicle').click();
    await expect.poll(async () => dist2D(start, (await snap(page)).vehicle.position), { timeout: 10_000 }).toBeLessThan(3);

    await blurActive(page);
    await holdKeysUntil(page, ['KeyW'], (s) => dist2D(start, s.vehicle.position) > 6, { timeout: 25_000, message: 'drive away again' });
    const elapsedBefore = (await snap(page)).objective.elapsed;
    await page.getByTestId('dev-reset-level').click();
    await expect.poll(async () => {
      const s = await snap(page).catch(() => null);
      return !!s && dist2D(start, s.vehicle.position) < 3 && s.objective.elapsed < elapsedBefore;
    }, { timeout: 60_000, message: 'level restarted: car at start and timer reset' }).toBe(true);
    expectNoPageErrors(errors);
  });

  test('dev-complete-level completes the level', async ({ page, errors }) => {
    await startLevel(page, 6, { dev: true });
    await page.getByTestId('dev-complete-level').click();
    const done = page.getByTestId('completion-screen');
    await expect(done).toBeVisible({ timeout: 20_000 });
    await expect(done).toHaveAttribute('data-status', 'completed');
    expectNoPageErrors(errors);
  });
});
