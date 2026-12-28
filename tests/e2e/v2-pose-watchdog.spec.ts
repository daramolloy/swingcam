// The pose watchdog and the ?debug=1 log, with pose made to fail on purpose
// (window.__swingcamPoseFail: every detect call throws, as a broken GPU delegate would on iOS).
// Frames keep reaching the swing buffer, the watchdog steps GPU/CPU -> CPU (WASM) -> smaller
// input, the Pose stage lists the steps with the error, the on-screen log shows them, and pose
// comes back when the failure stops.
import { expect, test, type Page } from '../helpers/muted.ts';
import { installFakeCamera } from '../helpers/fakeCamera.ts';

type Debug = { camera: { frames: number }; pose: { frames: number; detected: number; delegate: string; error: string; recovery: string[] } };
type Stage = { id: string; status: string; reason: string; metrics: { label: string; value: string }[] };
const dbg = (page: Page) => page.evaluate(() => (window as unknown as { __swingcam: Debug }).__swingcam);

test('a failing pose: frames keep flowing, the watchdog steps down, the Pose stage and the debug log say so, pose recovers', async ({ page, browserName }) => {
  test.fixme(browserName === 'firefox', 'MediaPipe pose aborts in headless Firefox (see v2-devices.spec.ts)');
  test.setTimeout(240_000);
  await installFakeCamera(page);
  await page.goto('./?pose=cpu&debug=1');
  await expect(page.getByTestId('debug-log')).toContainText('debug log on');
  await page.getByRole('button', { name: /start camera/i }).click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  await expect.poll(async () => (await dbg(page)).pose.frames, { timeout: 60_000 }).toBeGreaterThan(3);
  expect((await dbg(page)).pose.delegate).toMatch(/^CPU/); // ?pose=cpu

  await page.evaluate(() => ((window as unknown as { __swingcamPoseFail?: string }).__swingcamPoseFail = 'test: delegate broken'));
  // two steps: a new CPU landmarker, then a smaller input
  await expect.poll(async () => (await dbg(page)).pose.recovery.length, { timeout: 90_000 }).toBeGreaterThanOrEqual(2);
  const f0 = (await dbg(page)).camera.frames;
  await page.waitForTimeout(2000);
  const d = await dbg(page);
  console.log(`[${browserName}] watchdog: ${d.pose.recovery.join(' | ')}`);
  expect(d.camera.frames).toBeGreaterThan(f0); // frames do not wait for pose
  expect(d.pose.recovery.join(' ')).toMatch(/new landmarker on the CPU \(WASM\)/);
  expect(d.pose.recovery.join(' ')).toMatch(/at 256 px/);
  await expect(page.getByTestId('debug-log')).toContainText('pose watchdog');

  // the Pose stage shows the steps and the error
  await page.getByTestId('pipeline-button').click();
  await page.getByTestId('pipeline-source-live').click();
  await expect.poll(async () => {
    const v = await page.evaluate(() => (window as unknown as { __swingcamPipeline?: { stages: Stage[] } }).__swingcamPipeline);
    return v?.stages?.[1]?.metrics?.filter((m) => m.label.startsWith('Watchdog')).length ?? 0;
  }, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await page.getByTestId('pipeline-close').click();

  // the failure stops: pose finds the golfer again
  await page.evaluate(() => delete (window as unknown as { __swingcamPoseFail?: string }).__swingcamPoseFail);
  const p0 = (await dbg(page)).pose.detected;
  await expect.poll(async () => (await dbg(page)).pose.detected, { timeout: 60_000 }).toBeGreaterThan(p0 + 3);
});
