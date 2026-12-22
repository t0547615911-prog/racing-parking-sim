/** @levels — every level loads and renders without errors; screenshot + software-FPS sample per level. */
import { test, expect, startLevel, snapshot, parseNum, expectNoPageErrors, shot, annotate, pad2, LEVELS } from './helpers';

for (const level of LEVELS) {
  test(`@levels level ${pad2(level.id)} ${level.slug} loads and renders`, async ({ page, errors }) => {
    await startLevel(page, level.id, { dev: true });
    await expect(page.getByTestId('hud')).toBeVisible();
    await expect(page.getByTestId('game-root').locator('canvas')).toHaveCount(1);
    if (level.type === 'race') await expect(page.getByTestId('hud-checkpoints')).toBeVisible();
    else await expect(page.getByTestId('hud-parking')).toBeVisible();
    await page.waitForTimeout(1_500);
    expectNoPageErrors(errors);
    await shot(page, `level-${pad2(level.id)}-${level.slug}`);

    const fpsText = await page.getByTestId('dev-fps').textContent().catch(() => null);
    const s = await snapshot(page);
    const fps = Number.isFinite(parseNum(fpsText)) ? parseNum(fpsText) : s?.debug.fps;
    annotate(test.info(), 'fps-software',
      `${fps ?? 'n/a'} fps (SwiftShader software WebGL, 2 vCPU — NOT representative of GPU hardware); ` +
      `drawCalls=${s?.debug.drawCalls ?? 'n/a'} triangles=${s?.debug.triangles ?? 'n/a'} bodies=${s?.debug.bodies ?? 'n/a'}`);
    expect(s?.objective.status).toBe('running');
  });
}
