// Ticket D: device compatibility and performance, in every installed Playwright browser
// (chromium, webkit, firefox; see playwright.config.ts) with the canvas fake camera
// (tests/helpers/fakeCamera.ts): camera selection front/rear with the rear best-accuracy mode,
// the constraint fallback chain, frames flowing and pose running per browser, the adaptive
// quality reacting to a slowed pose call, pausing when hidden (battery), buffers sized by the
// camera rate (memory), PWA service worker and install prompt.
import { expect, test, type Page } from '../helpers/muted.ts';
import { join } from 'node:path';
import { installFakeCamera, type FakeCamOptions } from '../helpers/fakeCamera.ts';

type Debug = {
  camera: { width: number; height: number; fps: number; frames: number; facing: string; attempts: number; label: string };
  pose: { frames: number; detected: number; delegate: string; ms: number; summary: string };
  video: { state: string; source: string };
  device: { os: string; browser: string; engine: string; features: Record<string, unknown>; profile: { delegate: string; mirror: boolean; callouts: boolean; bigResults: boolean; width: number; replaySeconds: number } };
  quality: { adaptive: boolean; level: number; inputMax: number; stride: number; meanMs: number; budgetMs: number; changes: number };
  memory: { ringSlots: number; ringFps: number; replaySeconds: number };
  power: { paused: boolean; wakeLock: string };
  pwa: { sw: string };
  errors: string[];
  shots?: unknown[];
};
type Fake = { calls: { video: Record<string, unknown> | true }[]; opened: string[]; drawn: number; spoken: string[] };

const dbg = (page: Page) => page.evaluate(() => (window as unknown as { __swingcam: Debug }).__swingcam);
const fake = (page: Page) => page.evaluate(() => (window as unknown as { __fakecam: Fake }).__fakecam);

async function start(page: Page, opts: FakeCamOptions & { query?: string; camera?: 'front' | 'rear' } = {}) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await installFakeCamera(page, opts);
  await page.goto(`./${opts.query ?? '?delegate=cpu'}`);
  if (opts.camera) await page.getByTestId(`camera-${opts.camera}`).click();
  await page.getByRole('button', { name: /start camera/i }).click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  return errors;
}

// Known defect (pre-existing on main 3d2224c, 28 Dec): in headless Firefox 162 (Playwright
// firefox-1589, llvmpipe WebGL2) MediaPipe's pose graph aborts on every call ("Check failed:
// delegate_graph_context", then "index out of bounds"), on the CPU delegate too, so no pose frames.
// Frames, camera selection, quality and PWA are still checked in Firefox; the real-pose checks are
// marked fixme there until that is solved (not verified on a desktop Firefox with a GPU).
const FIREFOX_POSE = 'MediaPipe pose aborts in headless Firefox (pre-existing, see the comment above)';

const mirrored = (page: Page) => page.getByTestId('preview').evaluate((el) => /matrix\(-1, 0, 0, 1/.test(getComputedStyle(el).transform));

test('front camera: frames flow, pose runs, the per-browser profile picks the delegate and frame callback', async ({ page, browserName }) => {
  // no ?delegate: the device profile chooses (Firefox starts on the CPU)
  const errors = await start(page, { query: '' });
  await expect.poll(async () => (await dbg(page)).camera.frames, { timeout: 60_000 }).toBeGreaterThan(30);
  if (browserName === 'firefox') test.info().annotations.push({ type: 'fixme', description: FIREFOX_POSE + ': pose-frames check not run' });
  else await expect.poll(async () => (await dbg(page)).pose.frames, { timeout: 90_000 }).toBeGreaterThan(20);
  const d = await dbg(page);
  const f = await fake(page);
  console.log(
    `[${browserName}] ${d.device.browser}/${d.device.engine} on ${d.device.os}: camera ${d.camera.width}x${d.camera.height} ${d.camera.fps.toFixed(1)} fps via ${d.video.source}, ` +
      `pose ${d.pose.frames} frames (${d.pose.detected} with a person) ${d.pose.summary}; quality L${d.quality.level} ${d.quality.inputMax}px /${d.quality.stride}; features ${JSON.stringify(d.device.features)}`,
  );
  const first = f.calls[0].video as { facingMode: unknown; frameRate: unknown; width: unknown };
  expect(first.facingMode).toEqual({ ideal: 'user' });
  expect(first.frameRate).toEqual({ ideal: 60 });
  expect(first.width).toEqual({ ideal: 1280 });
  expect(d.camera.facing).toBe('user');
  expect(d.camera.width).toBe(640);
  expect(await mirrored(page)).toBe(true);
  expect(d.device.profile.delegate).toBe(browserName === 'firefox' ? 'CPU' : 'GPU');
  // rVFC where the browser has it (Firefox only since 132), else polling
  expect(d.video.source).toBe((d.device.features as { rvfc: boolean }).rvfc ? 'rvfc' : 'currentTime');
  expect(d.video.state).toBe('ok');
  expect(errors).toEqual([]);
});

test('pose finds the rendered golfer in the fake camera', async ({ page, browserName }) => {
  test.fixme(browserName === 'firefox', FIREFOX_POSE);
  await start(page);
  await expect.poll(async () => (await dbg(page)).pose.detected, { timeout: 90_000 }).toBeGreaterThan(5);
});

test('rear camera best-accuracy mode: exact environment camera, high resolution, no mirror, spoken callouts', async ({ page }) => {
  const errors = await start(page, { camera: 'rear' });
  await expect.poll(async () => (await dbg(page)).camera.frames, { timeout: 60_000 }).toBeGreaterThan(10);
  const d = await dbg(page);
  const f = await fake(page);
  expect(f.calls[0].video).toMatchObject({ facingMode: { exact: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } });
  expect(f.opened).toEqual(['fake-rear']);
  expect(d.camera.facing).toBe('environment');
  expect(d.device.profile).toMatchObject({ mirror: false, callouts: true, bigResults: true });
  expect(await mirrored(page)).toBe(false);
  await expect.poll(async () => (await fake(page)).spoken.join(' | ')).toMatch(/rear camera/i);
  expect(errors).toEqual([]);
});

test('rear camera asked for on a device without one: falls back to the front camera and says so', async ({ page }) => {
  await start(page, { camera: 'rear', noRear: true });
  const d = await dbg(page);
  const f = await fake(page);
  expect(f.calls.length).toBeGreaterThanOrEqual(2);
  expect(f.opened).toEqual(['fake-front']);
  expect(d.camera.facing).toBe('user');
  // the facing actually delivered decides the mirroring
  expect(await mirrored(page)).toBe(true);
  await expect(page.getByTestId('camera-note')).toContainText(/front camera/i);
});

test('an overconstrained first request is retried with looser constraints', async ({ page }) => {
  const errors = await start(page, { overconstrainedOnce: true });
  await expect.poll(async () => (await dbg(page)).camera.frames, { timeout: 60_000 }).toBeGreaterThan(10);
  const d = await dbg(page);
  expect(d.camera.attempts).toBe(2);
  expect((await fake(page)).calls.length).toBe(2);
  expect(errors).toEqual([]);
});

// The pose call is the stub runner (?posestub=1: same timing and quality path, no model), so its
// cost is exactly the injected delay and the test does not depend on how loaded this machine is
// (real CPU pose measured 30-400 ms per call here depending on the load).
test('adaptive quality: a slowed pose call lowers the pose input size and rate, and it recovers', async ({ page, browserName }) => {
  test.setTimeout(240_000);
  await start(page, { query: '?delegate=cpu&posestub=1' });
  await expect.poll(async () => (await dbg(page)).pose.frames, { timeout: 90_000 }).toBeGreaterThan(20);
  await page.waitForTimeout(3000);
  const base = await dbg(page);
  expect(base.quality.level).toBe(0);
  expect(base.quality.inputMax).toBe(640);
  console.log(`[${browserName}] quality before: L${base.quality.level} ${base.quality.inputMax}px /${base.quality.stride}, ${base.quality.meanMs.toFixed(0)} ms vs budget ${base.quality.budgetMs.toFixed(0)}`);
  expect(base.quality.adaptive).toBe(true);
  // every pose call now takes 400 ms: more than the lowest level's budget (three frames) even at
  // the ~11 fps the canvas fake camera delivers on a loaded machine
  await page.evaluate(() => ((window as unknown as { __swingcamPoseDelayMs: number }).__swingcamPoseDelayMs = 400));
  await expect.poll(async () => (await dbg(page)).quality.stride, { timeout: 60_000 }).toBeGreaterThanOrEqual(3);
  const slow = await dbg(page);
  expect(slow.quality.inputMax).toBeLessThan(640);
  expect(slow.quality.level).toBeGreaterThan(base.quality.level);
  expect(slow.quality.changes).toBeGreaterThan(base.quality.changes);
  await page.evaluate(() => ((window as unknown as { __swingcamPoseDelayMs: number }).__swingcamPoseDelayMs = 0));
  await expect.poll(async () => (await dbg(page)).quality.level, { timeout: 90_000 }).toBeLessThan(slow.quality.level);
  const back = await dbg(page);
  console.log(
    `[${browserName}] quality: start L${base.quality.level} (${base.quality.meanMs.toFixed(0)} ms), slowed L${slow.quality.level} ${slow.quality.inputMax}px /${slow.quality.stride} (${slow.quality.meanMs.toFixed(0)} ms vs budget ${slow.quality.budgetMs.toFixed(0)}), recovered L${back.quality.level}; ${back.quality.changes} changes`,
  );
  await expect(page.getByTestId('probe')).toContainText(/L\d/);
});

test('battery: pose pauses while the page is hidden and resumes when visible; buffers are sized by the camera rate', async ({ page }) => {
  // the stub pose runner (same frame loop and pause path, no model): this checks pausing, not pose
  await start(page, { query: '?delegate=cpu&posestub=1' });
  await expect.poll(async () => (await dbg(page)).pose.frames, { timeout: 90_000 }).toBeGreaterThan(10);
  const setHidden = (hidden: boolean) =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await setHidden(true);
  await expect.poll(async () => (await dbg(page)).power.paused).toBe(true);
  const a = (await dbg(page)).pose.frames;
  await page.waitForTimeout(1500);
  expect((await dbg(page)).pose.frames - a).toBeLessThanOrEqual(1);
  await setHidden(false);
  await expect.poll(async () => (await dbg(page)).pose.frames, { timeout: 30_000 }).toBeGreaterThan(a + 5);
  const m = (await dbg(page)).memory;
  // two rings of 2 s at the camera's 30 fps (not 60): 2 x 61 slots
  expect(m.ringFps).toBe(30);
  expect(m.ringSlots).toBe(2 * (Math.ceil(m.replaySeconds * 30) + 1));
});

test('PWA: the service worker activates and the install prompt is offered when the browser fires it', async ({ page, browserName }) => {
  await start(page);
  const hasSw = await page.evaluate(() => 'serviceWorker' in navigator);
  if (hasSw) await expect.poll(async () => (await dbg(page)).pwa.sw, { timeout: 60_000 }).toBe('active');
  // what Chrome / Edge / Android fire when the app is installable
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt') as Event & { prompt: () => Promise<void>; userChoice: Promise<unknown> };
    e.prompt = async () => {
      (window as unknown as { __prompted: boolean }).__prompted = true;
    };
    e.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(e);
  });
  await page.getByTestId('install-button').click();
  expect(await page.evaluate(() => (window as unknown as { __prompted?: boolean }).__prompted)).toBe(true);
  console.log(`[${browserName}] service worker: ${hasSw ? (await dbg(page)).pwa.sw : 'not supported'}`);
});

// One shot through the stepped clip in rear mode: the big post-swing results and the spoken
// shot callout. Slow (real pose on every clip frame), so Chromium only.
const CLIP = join(import.meta.dirname, '../../.cache/fakecam.webm');
test('rear mode after a swing: big results on screen and the shot is spoken', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'the stepped clip run is the slow path; Chromium covers it');
  test.setTimeout(420_000);
  await installFakeCamera(page);
  await page.addInitScript(() => localStorage.setItem('swingcam.settings.v1', JSON.stringify({ camera: 'rear' })));
  await page.route('**/fakecam.webm', (r) => r.fulfill({ path: CLIP, contentType: 'video/webm' }));
  await page.goto('./?clip=fakecam.webm&clipfps=30&delegate=cpu');
  await page.getByRole('button', { name: /start camera/i }).click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  await expect.poll(async () => (await dbg(page)).shots?.length ?? 0, { timeout: 360_000 }).toBeGreaterThan(0);
  await expect(page.getByTestId('big-results')).toBeVisible();
  await expect(page.getByTestId('big-results')).toContainText(/yd/);
  await expect.poll(async () => (await fake(page)).spoken.join(' | ')).toMatch(/yards, .*Tempo/);
});
