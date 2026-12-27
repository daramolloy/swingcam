// Headless Chromium with the synthetic fake camera (see scripts/make-fake-camera.ts).
import { expect, test, type Page } from '@playwright/test';

type Debug = {
  camera: { width: number; height: number; fps: number; frames: number };
  pose: { frames: number; detected: number; delegate: string; ms: number };
  state: string;
};

const dbg = (page: Page) => page.evaluate(() => (window as unknown as { __swingcam: Debug }).__swingcam);

// CPU delegate: SwiftShader WebGL in headless Chromium is far slower than XNNPACK
async function start(page: Page, query = '?delegate=cpu') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`./${query}`);
  await page.getByRole('button', { name: /start camera/i }).click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  return errors;
}

test('loads, opens the fake camera, shows the probe panel and runs pose every frame', async ({ page }) => {
  const errors = await start(page);
  await expect.poll(async () => (await dbg(page)).camera.frames, { timeout: 30_000 }).toBeGreaterThan(30);
  await expect.poll(async () => (await dbg(page)).pose.frames, { timeout: 60_000 }).toBeGreaterThan(30);
  const d = await dbg(page);
  console.log(`camera ${d.camera.width}x${d.camera.height} @ ${d.camera.fps.toFixed(1)} fps; pose ${d.pose.frames} frames, ${d.pose.detected} with a person, ${d.pose.delegate}, ${d.pose.ms.toFixed(1)} ms/frame`);
  expect(d.camera.width).toBe(640);
  expect(d.camera.height).toBe(360);
  // the probe panel shows the real resolution and fps
  await expect(page.getByTestId('probe')).toContainText('640');
  await expect(page.getByTestId('probe')).toContainText(/fps/i);
  // preview mirrored, processing unmirrored
  const transform = await page.locator('[data-testid=preview]').evaluate((el) => getComputedStyle(el).transform);
  expect(transform).toMatch(/matrix\(-1, 0, 0, 1/);
  expect(errors).toEqual([]);
});

test('the pose model finds the rendered golfer in the synthetic clip', async ({ page }) => {
  await start(page);
  await expect.poll(async () => (await dbg(page)).pose.detected, { timeout: 60_000 }).toBeGreaterThan(10);
});
