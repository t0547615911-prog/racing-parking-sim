/** @controls — level 1 driving controls (dev mode is used only to read window.__RPS__ snapshots). */
import {
  test, expect, startLevel, snap, holdKeysUntil, waitStopped, blurActive, dist2D, angleDelta, parseNum,
  expectNoPageErrors, annotate, shot,
} from './helpers';

test.describe('@controls level 1', () => {
  test.beforeEach(async ({ page }) => {
    await startLevel(page, 1, { dev: true });
  });

  test('W accelerates: HUD speed and snapshot speed > 10 km/h', async ({ page, errors }) => {
    await holdKeysUntil(page, ['KeyW'], (s) => s.vehicle.speedKmh > 10, { minMs: 3_000, timeout: 25_000, message: 'accelerate' });
    const s = await snap(page);
    expect(s.vehicle.speedKmh).toBeGreaterThan(10);
    expect(s.vehicle.forwardSpeed).toBeGreaterThan(0);
    // HUD updates at ~15 Hz and the car coasts; it should still read > 10 right after release
    await expect.poll(async () => parseNum(await page.getByTestId('hud-speed').textContent()), { timeout: 5_000 }).toBeGreaterThan(10);
    await shot(page, 'controls-accelerating');
    expectNoPageErrors(errors);
  });

  test('S brakes while moving, then reverses from standstill', async ({ page, errors }) => {
    const moving = await holdKeysUntil(page, ['KeyW'], (s) => s.vehicle.speedKmh > 15, { timeout: 25_000, message: 'accelerate' });
    // brake: speed must drop
    const braking = await holdKeysUntil(
      page, ['KeyS'], (s) => s.vehicle.forwardSpeed < moving.vehicle.forwardSpeed * 0.5,
      { timeout: 15_000, message: 'brake' },
    );
    expect(braking.vehicle.forwardSpeed).toBeLessThan(moving.vehicle.forwardSpeed);
    await waitStopped(page);
    // reverse from standstill
    const rev = await holdKeysUntil(page, ['KeyS'], (s) => s.vehicle.forwardSpeed < -0.3, { timeout: 20_000, message: 'reverse' });
    expect(rev.vehicle.forwardSpeed).toBeLessThan(0);
    annotate(test.info(), 'reverse-gear', `gear while reversing: ${rev.vehicle.gear}`);
    expectNoPageErrors(errors);
  });

  test('A and D steer with opposite yaw changes', async ({ page, errors }) => {
    // steering input sign (works at standstill)
    const left = await holdKeysUntil(page, ['KeyA'], (s) => s.vehicle.steering < -0.1, { timeout: 5_000, message: 'steer left' });
    expect(left.vehicle.steering).toBeLessThan(0);
    await page.waitForTimeout(500);
    const right = await holdKeysUntil(page, ['KeyD'], (s) => s.vehicle.steering > 0.1, { timeout: 5_000, message: 'steer right' });
    expect(right.vehicle.steering).toBeGreaterThan(0);

    // yaw change while moving
    const yawTurn = async (key: 'KeyA' | 'KeyD') => {
      await page.keyboard.press('KeyR'); // back to start, upright
      await waitStopped(page);
      await holdKeysUntil(page, ['KeyW'], (s) => s.vehicle.speedKmh > 12, { timeout: 25_000, message: 'accelerate' });
      const before = await snap(page);
      await holdKeysUntil(page, ['KeyW', key], (s) => Math.abs(angleDelta(before.vehicle.rotationY, s.vehicle.rotationY)) > 0.15,
        { timeout: 15_000, message: `turn ${key}` });
      const after = await snap(page);
      return angleDelta(before.vehicle.rotationY, after.vehicle.rotationY);
    };
    const dA = await yawTurn('KeyA');
    const dD = await yawTurn('KeyD');
    annotate(test.info(), 'yaw-delta', `A: ${dA.toFixed(3)} rad, D: ${dD.toFixed(3)} rad`);
    expect(Math.sign(dA)).not.toBe(0);
    expect(Math.sign(dA)).toBe(-Math.sign(dD));
    // Contract: yaw is CCW from +Y, so steering left (A) must increase yaw.
    expect.soft(dA, 'A (left) should increase yaw per types.ts convention').toBeGreaterThan(0);
    expectNoPageErrors(errors);
  });

  test('Space engages handbrake', async ({ page, errors }) => {
    await blurActive(page);
    await holdKeysUntil(page, ['Space'], (s) => s.vehicle.handbrake === true, { minMs: 300, timeout: 5_000, message: 'handbrake on' });
    await expect.poll(async () => (await snap(page)).vehicle.handbrake, { timeout: 5_000 }).toBe(false);
    expectNoPageErrors(errors);
  });

  test('R resets the car near the start', async ({ page, errors }) => {
    const start = (await snap(page)).vehicle.position;
    await holdKeysUntil(page, ['KeyW', 'KeyD'], (s) => dist2D(start, s.vehicle.position) > 8, { timeout: 25_000, message: 'drive away' });
    expect(dist2D(start, (await snap(page)).vehicle.position)).toBeGreaterThan(8);
    await page.keyboard.press('KeyR');
    await expect.poll(async () => dist2D(start, (await snap(page)).vehicle.position), { timeout: 10_000 }).toBeLessThan(3);
    const s = await snap(page);
    expect(Math.abs(s.vehicle.forwardSpeed)).toBeLessThan(2);
    expectNoPageErrors(errors);
  });

  test('Esc pauses (pause-menu), Resume hides it and simulation stops while paused', async ({ page, errors }) => {
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-menu')).toBeVisible();
    await expect(page.getByTestId('btn-restart')).toBeVisible();
    await expect(page.getByTestId('btn-quit')).toBeVisible();
    const t1 = (await snap(page)).objective.elapsed;
    await page.waitForTimeout(1_200);
    const t2 = (await snap(page)).objective.elapsed;
    expect(t2 - t1, 'objective timer must not advance while paused').toBeLessThan(0.1);
    await shot(page, 'controls-pause-menu');
    await page.getByTestId('btn-resume').click();
    await expect(page.getByTestId('pause-menu')).toBeHidden();
    await expect.poll(async () => (await snap(page)).objective.elapsed, { timeout: 10_000 }).toBeGreaterThan(t2 + 0.3);
    expectNoPageErrors(errors);
  });

  test('cockpit-only camera: single canvas, no camera-switch controls', async ({ page, errors }) => {
    // Check documented in docs/QA_REPORT.md: (1) exactly one WebGL canvas in game-root (no picture-in-picture
    // chase cam), (2) no UI control mentioning camera/view/chase/third-person, (3) pressing C / V (typical
    // camera keys) does not add canvases or throw. The in-cockpit view itself is verified visually via screenshot.
    await expect(page.getByTestId('game-root').locator('canvas')).toHaveCount(1);
    await expect(page.locator('canvas')).toHaveCount(1);
    await expect(page.locator('[data-testid*="camera" i]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /camera|third.?person|chase|change view|switch view/i })).toHaveCount(0);
    await shot(page, 'controls-cockpit-view-before-c');
    await page.keyboard.press('KeyC');
    await page.keyboard.press('KeyV');
    await page.waitForTimeout(500);
    await expect(page.locator('canvas')).toHaveCount(1);
    await shot(page, 'controls-cockpit-view-after-c');
    annotate(test.info(), 'cockpit-check', 'single canvas; no camera testids/buttons; C/V keys inert (compare screenshots controls-cockpit-view-*)');
    expectNoPageErrors(errors);
  });
});
