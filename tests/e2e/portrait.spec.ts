// A phone camera: a 360x640 portrait stream on a phone-sized viewport (a separate file, as the
// fake camera is a browser launch option).
import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

type Debug = {
  camera: { width: number; height: number; fps: number; frames: number };
  pose: { frames: number; detected: number; delegate: string; ms: number; warmupMs: number; summary: string };
  video: { state: string; source: string; paused: boolean };
  errors: string[];
};
const dbg = (page: Page) => page.evaluate(() => (window as unknown as { __swingcam: Debug }).__swingcam);

async function start(page: Page, query = '?delegate=cpu') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`./${query}`);
  await page.getByRole('button', { name: /start camera/i }).click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  return errors;
}

const portrait = join(import.meta.dirname, '../../.cache/fakecam-portrait.y4m');
test.use({
  viewport: { width: 390, height: 844 },
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${portrait}`, '--autoplay-policy=no-user-gesture-required'],
  },
});

test('runs on a 360x640 portrait stream, says landscape is intended, and the layout fits', async ({ page }) => {
  const errors = await start(page);
  await expect.poll(async () => (await dbg(page)).pose.frames, { timeout: 90_000 }).toBeGreaterThan(20);
  const d = await dbg(page);
  console.log(`portrait: ${d.camera.width}x${d.camera.height} @ ${d.camera.fps.toFixed(1)} fps, pose ${d.pose.detected}/${d.pose.frames} with a person`);
  expect([d.camera.width, d.camera.height]).toEqual([360, 640]);
  expect(d.pose.detected).toBeGreaterThan(d.pose.frames / 2);
  await expect(page.getByTestId('portrait-note')).toContainText(/landscape/i);
  await expect(page.getByTestId('probe')).toContainText('360×640');
  // nothing sticks out of the phone viewport (the probe line is in the health card)
  await page.getByTestId('health-chip').click();
  for (const id of ['probe', 'portrait-note', 'badge', 'clubs']) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(390 + 0.5);
  }
  expect(errors).toEqual([]);
});
