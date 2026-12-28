// The 3D range on its own (?range=1, no camera): every view draws, stays within a phone-friendly
// draw-call budget, stops rendering once the ball is at rest, and throws nothing.
// SHOTS_DIR=<dir> saves a screenshot per view.
import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

const shots = process.env.SHOTS_DIR;
const canvas = (page: Page) => page.getByTestId('range-canvas');
const stat = (page: Page, k: string) => canvas(page).evaluate((c, key) => Number((c as HTMLCanvasElement).dataset[key] ?? 0), k);

async function settle(page: Page) {
  // rendering stops once the ball is at rest and the camera has settled
  let last = -1;
  await expect
    .poll(async () => {
      const f = await stat(page, 'frames');
      const same = f === last;
      last = f;
      return same && f > 1;
    }, { timeout: 30_000, intervals: [700] })
    .toBe(true);
}

for (const [name, query, viewport] of [
  ['fly-driver-draw', 'club=DR&path=3&face=0&view=fly', { width: 1280, height: 800 }],
  ['tee-7i-fade', 'club=7i&path=-3&face=0&view=tee', { width: 1280, height: 800 }],
  ['top-dispersion', 'club=7i&path=1&face=0&view=top', { width: 1280, height: 800 }],
  ['phone-fly-3w', 'club=3W&path=0&face=1&view=fly', { width: 390, height: 844 }],
] as const) {
  test(`range view ${name}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.setViewportSize(viewport);
    await page.goto(`./?range=1&${query}`);
    await expect(page.getByTestId('range-lab')).toContainText('carry');
    await settle(page);
    const calls = await stat(page, 'calls'), tris = await stat(page, 'triangles'), frames = await stat(page, 'frames');
    console.log(`${name}: ${calls} draw calls, ${tris} triangles, ${frames} frames rendered`);
    expect(calls).toBeGreaterThan(5);
    expect(calls).toBeLessThan(150);
    expect(tris).toBeLessThan(150_000);
    const size = await canvas(page).evaluate((c) => (c as HTMLCanvasElement).toDataURL('image/png').length);
    expect(size).toBeGreaterThan(5000);
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
    expect(errors).toEqual([]);
  });
}

test('switching to the top view glides there and stops rendering', async ({ page }) => {
  await page.goto('./?range=1&club=DR&path=2&face=0&view=fly');
  await settle(page);
  const before = await stat(page, 'frames');
  await page.getByTestId('range-view-top').click();
  await expect(page.getByTestId('range-view-top')).toHaveAttribute('aria-pressed', 'true');
  await settle(page);
  expect(await stat(page, 'frames')).toBeGreaterThan(before);
});
