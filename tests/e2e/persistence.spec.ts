/** @persistence — progress + settings survive reload and are stored server-side (SQLite). */
import { test, expect, startLevel, expectNoPageErrors, shot } from './helpers';
import type { Page } from '@playwright/test';

async function playerId(page: Page): Promise<string> {
  const id = await page.evaluate(() => localStorage.getItem('rps.playerId'));
  expect(id, 'localStorage rps.playerId must be set').toBeTruthy();
  return id!;
}

async function openLevelSelect(page: Page, url = '/') {
  await page.goto(url);
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('btn-level-select').click();
  await expect(page.getByTestId('level-select')).toBeVisible();
}

test.describe('@persistence', () => {
  test('completing level 1 is saved to the API and shown after reload', async ({ page, errors }) => {
    // fresh browser context => fresh player; level 1 starts not completed
    await openLevelSelect(page);
    await expect(page.getByTestId('level-card-1')).toHaveAttribute('data-completed', 'false');

    await startLevel(page, 1, { dev: true });
    await page.getByTestId('dev-complete-level').click();
    const done = page.getByTestId('completion-screen');
    await expect(done).toBeVisible({ timeout: 20_000 });
    await expect(done).toHaveAttribute('data-status', 'completed');

    const pid = await playerId(page);
    await expect.poll(async () => {
      const res = await page.request.get('/api/progress', { headers: { 'X-Player-Id': pid } });
      if (!res.ok()) return `HTTP ${res.status()}`;
      const rows = (await res.json()) as Array<{ levelId: number; completed: boolean }>;
      return rows.find((r) => r.levelId === 1)?.completed ?? 'missing';
    }, { timeout: 15_000, message: 'GET /api/progress shows level 1 completed' }).toBe(true);

    // reload without dev mode: card reflects stored progress
    await openLevelSelect(page, '/');
    await expect(page.getByTestId('level-card-1')).toHaveAttribute('data-completed', 'true');
    expect(await playerId(page)).toBe(pid); // same player after reload
    await shot(page, 'persistence-level-select-after-complete');
    expectNoPageErrors(errors);
  });

  test('settings (quality, sound) persist across reload and via GET /api/settings', async ({ page, errors }) => {
    await page.goto('/');
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('btn-settings').click();
    await expect(page.getByTestId('settings-screen')).toBeVisible();

    const quality = page.getByTestId('select-quality');
    const current = await quality.inputValue();
    const target = current === 'low' ? 'medium' : 'low';
    await quality.selectOption(target);

    const sound = page.getByTestId('toggle-sound');
    const soundIsCheckbox = await sound.evaluate((el) => el instanceof HTMLInputElement && el.type === 'checkbox');
    let soundTarget: boolean | null = null;
    if (soundIsCheckbox) {
      soundTarget = !(await sound.isChecked());
      await sound.setChecked(soundTarget);
    }

    await page.getByTestId('btn-save-settings').click();
    const pid = await playerId(page);

    await expect.poll(async () => {
      const res = await page.request.get('/api/settings', { headers: { 'X-Player-Id': pid } });
      return res.ok() ? (await res.json()).graphicsQuality : `HTTP ${res.status()}`;
    }, { timeout: 10_000, message: 'GET /api/settings graphicsQuality' }).toBe(target);
    if (soundTarget !== null) {
      const res = await page.request.get('/api/settings', { headers: { 'X-Player-Id': pid } });
      expect.soft((await res.json()).soundEnabled).toBe(soundTarget);
    }

    await page.reload();
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('btn-settings').click();
    await expect(page.getByTestId('settings-screen')).toBeVisible();
    await expect(page.getByTestId('select-quality')).toHaveValue(target);
    if (soundTarget !== null) {
      if (soundTarget) await expect.soft(page.getByTestId('toggle-sound')).toBeChecked();
      else await expect.soft(page.getByTestId('toggle-sound')).not.toBeChecked();
    }
    await shot(page, 'persistence-settings-after-reload');
    expectNoPageErrors(errors);
  });
});
