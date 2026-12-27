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

// clip time of an app timestamp, from the frame-index barcode trace (?trace=1)
function clipTime(trace: { i: number; t: number }[], t: number, fps: number) {
  let best = trace[0];
  for (const r of trace) if (Math.abs(r.t - t) < Math.abs(best.t - t)) best = r;
  return best.i / fps + (t - best.t);
}

test('detects the swing in the synthetic clip with real pose, shows tempo and the slow-mo replay', async ({ page }) => {
  const errors = await start(page, '?delegate=cpu&trace=1');
  // the clip loops every 6 s with one swing (true tempo 3.0:1)
  await expect.poll(async () => ((await dbg(page)) as unknown as { shots?: unknown[] }).shots?.length ?? 0, { timeout: 40_000 }).toBeGreaterThan(0);
  const d = (await dbg(page)) as unknown as {
    shots: { tempo: number; backswingS: number; downswingS: number }[];
    events: { type: string; t: number }[];
    trace: { i: number; t: number }[];
    camera: { fps: number };
  };
  const s = d.shots[0];
  const ct = (k: string) => clipTime(d.trace, d.events.find((e) => e.type === k)!.t, 30);
  const err = (k: string, truth: number) => `${k} ${((ct(k) - truth) * 1000).toFixed(0)} ms`;
  console.log(
    `shot 1 at ${d.camera.fps.toFixed(1)} fps: tempo ${s.tempo.toFixed(2)} (true 3.00), backswing ${s.backswingS.toFixed(3)} s (0.900), downswing ${s.downswingS.toFixed(3)} s (0.300); ` +
      `timing error vs clip truth: ${err('takeaway', 2.2)}, ${err('top', 3.1)}, ${err('impact', 3.4)}`,
  );
  // Headless Chromium runs CPU pose at 18-30 fps with dropped frames, and pose lags a little in
  // the fast downswing, so this is a loose bound; the unit tests check the timing logic tightly.
  expect(s.tempo).toBeGreaterThan(2.2);
  expect(s.tempo).toBeLessThan(4.4);
  // events carry the capture-to-pose latency (about 80 ms here); impact must be within 0.12 s
  expect(Math.abs(ct('impact') - 3.4)).toBeLessThan(0.12);
  await expect(page.getByTestId('metrics')).toContainText('Tempo');
  await expect(page.getByTestId('replay')).toBeVisible();
  expect(errors).toEqual([]);
});
