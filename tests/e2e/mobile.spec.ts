// Phone / iOS WebKit conditions, headless: no requestVideoFrameCallback, a paused video, the pose
// warm-up vs steady-state numbers.
import { expect, test, type Page } from '@playwright/test';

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

test('without requestVideoFrameCallback the fps counter falls back to polling decoded frames', async ({ page }) => {
  await page.addInitScript(() => {
    delete (HTMLVideoElement.prototype as unknown as { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback;
  });
  const errors = await start(page);
  expect(await page.evaluate(() => 'requestVideoFrameCallback' in HTMLVideoElement.prototype)).toBe(false);
  await expect.poll(async () => (await dbg(page)).camera.frames, { timeout: 60_000 }).toBeGreaterThan(20);
  await expect.poll(async () => (await dbg(page)).camera.fps, { timeout: 30_000 }).toBeGreaterThan(3);
  const d = await dbg(page);
  console.log(`polled: ${d.camera.fps.toFixed(1)} fps, ${d.camera.frames} frames, pose ${d.pose.summary}`);
  expect(d.video.source).toBe('currentTime');
  // counts camera frames (30 fps clip), not display refreshes (60 Hz)
  expect(d.camera.fps).toBeLessThan(33);
  expect(d.video.state).toBe('ok');
  await expect(page.getByTestId('probe')).toContainText('polled');
  await expect(page.getByTestId('probe')).not.toContainText(' 0.0 fps');
  expect(errors).toEqual([]);
});

test('a paused video shows "video paused" with 0 fps, and tapping the probe resumes it', async ({ page }) => {
  await start(page);
  await expect.poll(async () => (await dbg(page)).camera.frames, { timeout: 60_000 }).toBeGreaterThan(10);
  await page.evaluate(() => document.querySelector('video')!.pause());
  const probe = page.getByTestId('probe');
  await expect(probe).toHaveAttribute('data-video', 'video paused', { timeout: 5_000 });
  await expect(probe).toContainText('video paused');
  expect((await dbg(page)).camera.fps).toBe(0);
  // the probe line lives in the health card
  await page.getByTestId('health-chip').click();
  await probe.click();
  await expect(probe).toHaveAttribute('data-video', 'ok', { timeout: 10_000 });
  await expect.poll(async () => (await dbg(page)).camera.fps, { timeout: 10_000 }).toBeGreaterThan(1);
});

test('a video that stops delivering frames shows "no new frames"', async ({ page }) => {
  await start(page);
  await expect.poll(async () => (await dbg(page)).camera.frames, { timeout: 60_000 }).toBeGreaterThan(10);
  // the track ends: the element stays "playing" but no new frame arrives
  await page.evaluate(() => {
    const v = document.querySelector('video')!;
    const s = v.srcObject as MediaStream;
    s.getVideoTracks()[0].stop();
  });
  await expect(page.getByTestId('probe')).toHaveAttribute('data-video', /no new frames|video paused/, { timeout: 10_000 });
  await expect(page.getByTestId('probe')).toContainText(/0 fps — (no new frames|video paused)/);
});

test('the probe reports the pose warm-up separately from the steady state', async ({ page }) => {
  await start(page);
  await expect.poll(async () => (await dbg(page)).pose.frames, { timeout: 90_000 }).toBeGreaterThan(25);
  const d = await dbg(page);
  console.log(`pose: ${d.pose.summary}; steady ${d.pose.ms.toFixed(1)} ms, warm-up ${d.pose.warmupMs.toFixed(0)} ms`);
  expect(d.pose.warmupMs).toBeGreaterThan(0);
  expect(d.pose.summary).toMatch(/^CPU \d+ ms \(warm-up \d+\)/);
  await expect(page.getByTestId('probe')).toContainText(/pose CPU \d+ ms \(warm-up \d+\)/);
});
