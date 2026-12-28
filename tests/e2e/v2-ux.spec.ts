// UX fixes on the stepped synthetic clip: the setup steps move on by themselves after a 3-2-1
// countdown (no tap while the golfer is in position), the state badge says what it waits for,
// and "Not a swing" drops the shot from history and goes back to READY.
import { expect, test } from '@playwright/test';
import { join } from 'node:path';

const CLIP = join(import.meta.dirname, '../../.cache/fakecam.webm');

const shotIds = (page: import('@playwright/test').Page) =>
  page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const r = indexedDB.open('swingcam');
        r.onsuccess = () => {
          const db = r.result;
          if (!db.objectStoreNames.contains('shots')) return resolve([]);
          const q = db.transaction('shots').objectStore('shots').getAllKeys();
          q.onsuccess = () => {
            db.close();
            resolve(q.result as number[]);
          };
        };
        r.onerror = () => resolve([]);
      }),
  );

test('setup auto-advances with a countdown; the badge says what it waits for; Not a swing discards the shot', async ({ page }) => {
  test.setTimeout(900_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.route('**/fakecam.webm', (r) => r.fulfill({ path: CLIP, contentType: 'video/webm' }));
  await page.goto('./?clip=fakecam.webm&clipfps=30&delegate=cpu');
  const ob = page.getByTestId('onboarding');
  await ob.getByRole('button', { name: /start camera/i }).click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });

  // frame check: green, then "On to the mat in 3, 2, 1", then the mat step with no tap
  await expect(ob).toHaveAttribute('data-step', 'frame');
  const countdown = ob.getByTestId('auto-advance');
  await expect(countdown).toBeVisible({ timeout: 180_000 });
  await expect(countdown).toHaveAttribute('data-count', /^[123]$/);
  await expect(ob).toHaveAttribute('data-step', 'mat', { timeout: 30_000 });

  // mat step: locks itself once the mat has been found for a second (the clip's next swing may
  // complete the setup straight from the mat step)
  await expect(ob).toHaveAttribute('data-step', /^(swing|done)$/, { timeout: 300_000 });

  // the badge and the line under it
  const badge = page.getByTestId('badge'), hint = page.getByTestId('state-hint');
  await expect(badge).toHaveText(/^(READY|ADDRESS|SWING|RESULT)$/);
  await expect(hint).not.toBeEmpty();

  // a shot: RESULT, then Not a swing
  await expect(page.getByTestId('metrics')).toBeVisible({ timeout: 600_000 });
  await expect.poll(async () => (await shotIds(page)).length, { timeout: 60_000 }).toBeGreaterThan(0);
  const before = await shotIds(page);
  const last = Math.max(...before);
  await page.getByTestId('shot-panel').getByRole('button', { name: /close/i }).click().catch(() => {});
  await page.getByTestId('not-a-swing').click();
  await expect(page.getByTestId('metrics')).toBeHidden();
  await expect.poll(async () => (await shotIds(page)).includes(last), { timeout: 15_000 }).toBe(false);
  // straight back to READY with the hint, unless the clip's next address already re-armed
  await expect(hint).toContainText(/discarded|swing when ready|hold still|address/i);
  // and the next swing is a shot again, with no tap
  await expect(page.getByTestId('metrics')).toBeVisible({ timeout: 120_000 });
  expect(errors).toEqual([]);
});
