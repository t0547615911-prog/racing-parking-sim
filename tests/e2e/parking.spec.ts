/** @parking — real parking detection on levels 6 (basic) and 9 (precision) via dev-auto-park. */
import { test, expect, startLevel, snap, expectNoPageErrors, shot, annotate, pad2, LEVELS } from './helpers';

/** holdSeconds is not in the snapshot; take it from the catalog text ("hold for N seconds"), default 3. */
function holdSecondsFor(id: number): number {
  const m = LEVELS.find((l) => l.id === id)?.completionCriteria.match(/hold for (\d+(?:\.\d+)?) seconds?/i);
  return m ? Number(m[1]) : 3;
}

for (const id of [6, 9]) {
  const level = LEVELS.find((l) => l.id === id)!;
  test.describe(`@parking level ${id} ${level.slug}`, () => {
    test(`not completed at start; auto-park completes via normal detection`, async ({ page, errors }) => {
      await startLevel(page, id, { dev: true });
      const hudParking = page.getByTestId('hud-parking');
      await expect(hudParking).toBeVisible();

      // 1) Sitting at the start must NOT complete the level.
      await page.waitForTimeout(3_000);
      const s0 = await snap(page);
      expect(s0.objective.status).toBe('running');
      expect(s0.objective.parking, 'parking levels must expose objective.parking').toBeTruthy();
      expect(s0.objective.parking!.inSpot).toBe(false);
      await expect(page.getByTestId('completion-screen')).toBeHidden();
      const hudBefore = (await hudParking.textContent()) ?? '';

      // 2) Auto-park places the car in the bay; the runtime's own hold timer must complete it.
      const hold = holdSecondsFor(id);
      const t0 = Date.now();
      await page.getByTestId('dev-auto-park').click();
      await expect.poll(async () => {
        const p = (await snap(page)).objective.parking;
        return !!p && p.inSpot && p.aligned;
      }, { timeout: 10_000, message: 'parking.inSpot && parking.aligned after auto-park' }).toBe(true);
      const hudAfter = (await hudParking.textContent()) ?? '';
      expect.soft(hudAfter, 'hud-parking text should change once aligned').not.toBe(hudBefore);
      await shot(page, `parking-${pad2(id)}-aligned`);

      const done = page.getByTestId('completion-screen');
      await expect(done).toBeVisible({ timeout: (hold + 15) * 1000 });
      const wall = (Date.now() - t0) / 1000;
      await expect(done).toHaveAttribute('data-status', 'completed');
      annotate(test.info(), 'park-to-complete', `${wall.toFixed(2)} s wall clock (holdSeconds≈${hold})`);
      // Completion must not be instantaneous: it requires holding in the bay (proves real detection, not completeLevel()).
      expect.soft(wall, 'completion should wait for the hold timer').toBeGreaterThanOrEqual(Math.min(1, hold) * 0.8);
      await shot(page, `parking-${pad2(id)}-completed`);
      expectNoPageErrors(errors);
    });
  });
}
