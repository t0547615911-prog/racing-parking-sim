/** @startup — main menu, no crashes, lazy canvas, backend health. */
import { test, expect, expectNoPageErrors, softNoConsoleErrors, shot } from './helpers';

test.describe('@startup', () => {
  test('main menu renders with title and no uncaught errors', async ({ page, errors }) => {
    await page.goto('/');
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 60_000 });
    await expect(page).toHaveTitle(/.+/);
    // Some visible heading/title text inside the menu
    await expect(page.getByTestId('main-menu')).toContainText(/racing|parking/i);
    await expect(page.getByTestId('btn-play')).toBeVisible();
    await expect(page.getByTestId('btn-level-select')).toBeVisible();
    await expect(page.getByTestId('btn-settings')).toBeVisible();
    await page.waitForTimeout(1_000); // let async init (API calls) settle
    await shot(page, 'startup-main-menu');
    expectNoPageErrors(errors);
    softNoConsoleErrors(errors);
  });

  test('no WebGL canvas until a level starts', async ({ page, errors }) => {
    await page.goto('/');
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('canvas')).toHaveCount(0);
    await page.getByTestId('btn-level-select').click();
    await expect(page.getByTestId('level-select')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);
    await shot(page, 'startup-level-select');
    // 10 level cards with type attributes
    for (let id = 1; id <= 10; id++) {
      const card = page.getByTestId(`level-card-${id}`);
      await expect(card).toBeVisible();
      await expect(card).toHaveAttribute('data-type', id <= 5 ? 'race' : 'parking');
      await expect(card).toHaveAttribute('data-completed', /^(true|false)$/);
    }
    await page.getByTestId('btn-start-level-1').click();
    await expect(page.getByTestId('hud')).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId('game-root').locator('canvas')).toHaveCount(1);
    expectNoPageErrors(errors);
  });

  test('backend health endpoint', async ({ request }) => {
    const res = await request.get('/api/health');
    expect(res.ok(), `GET /api/health -> ${res.status()}`).toBe(true);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.db).toBe('sqlite');
    const levels = await request.get('/api/levels');
    expect(levels.ok()).toBe(true);
    expect(((await levels.json()) as unknown[]).length).toBe(10);
  });
});
