/** @race — checkpoint detection + win/fail paths on level 1 (dev mode). */
import { test, expect, startLevel, snap, holdKeysUntil, blurActive, expectNoPageErrors, shot, annotate } from './helpers';

test.describe('@race level 1', () => {
  test.beforeEach(async ({ page }) => {
    await startLevel(page, 1, { dev: true });
  });

  test('checkpoint HUD starts at 0/n and real detection advances it', async ({ page, errors }) => {
    const hudCp = page.getByTestId('hud-checkpoints');
    await expect(hudCp).toHaveText(/^\s*0\s*\/\s*\d+/);
    const s0 = await snap(page);
    expect(s0.objective.checkpointIndex).toBe(0);
    expect(s0.objective.checkpointCount).toBeGreaterThan(0);
    await expect(hudCp).toContainText(String(s0.objective.checkpointCount));

    await page.getByTestId('dev-teleport-cp-0').click();
    await blurActive(page);
    // Teleport places the car just BEFORE gate 0; the gate must be detected by the normal runtime
    // (either immediately or after driving through it).
    await holdKeysUntil(page, ['KeyW'], (s) => s.objective.checkpointIndex >= 1 || s.objective.lap > 1,
      { timeout: 20_000, message: 'pass checkpoint 0' });
    await expect(hudCp).toHaveText(/^\s*[1-9]\d*\s*\/\s*\d+/);
    await shot(page, 'race-after-checkpoint-0');
    expectNoPageErrors(errors);
  });

  test('dev-win-race shows completion-screen completed', async ({ page, errors }) => {
    await page.getByTestId('dev-win-race').click();
    const done = page.getByTestId('completion-screen');
    await expect(done).toBeVisible({ timeout: 20_000 });
    await expect(done).toHaveAttribute('data-status', 'completed');
    await expect(page.getByTestId('result-score')).toBeVisible();
    await expect(page.getByTestId('result-time')).toBeVisible();
    await expect(page.getByTestId('result-stars')).toBeVisible();
    await expect(page.getByTestId('btn-next-level')).toBeVisible();
    await expect(page.getByTestId('btn-retry')).toBeVisible();
    await expect(page.getByTestId('btn-menu')).toBeVisible();
    await shot(page, 'race-completed');
    expectNoPageErrors(errors);
  });

  test('time-out fails the race', async ({ page, errors }) => {
    const s = await snap(page);
    const timeLeft = s.objective.timeLeft;
    test.skip(timeLeft == null, 'level 1 has no time limit');
    test.skip(timeLeft! > 100 && process.env.E2E_SLOW !== '1', `time limit ${timeLeft!.toFixed(0)} s too long for default run; set E2E_SLOW=1`);
    test.setTimeout((timeLeft! * 3 + 60) * 1000); // sim may run slower than real time under SwiftShader
    annotate(test.info(), 'time-limit', `${timeLeft} s`);
    const done = page.getByTestId('completion-screen');
    await expect(done).toBeVisible({ timeout: (timeLeft! * 3 + 30) * 1000 });
    await expect(done).toHaveAttribute('data-status', 'failed');
    await shot(page, 'race-failed-timeout');
    expectNoPageErrors(errors);
  });
});
