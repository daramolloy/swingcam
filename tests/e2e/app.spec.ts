// Headless Chromium with the synthetic fake camera (see scripts/make-fake-camera.ts).
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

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

// The same synthetic clip stepped frame by frame (?clip=): deterministic, whatever the CPU load.
const CLIP = join(import.meta.dirname, '../../.cache/fakecam.webm');
async function startClip(page: Page, extra = '') {
  // one frame per pose call: about 15 s per 6 s loop on an idle machine, several times that under load
  test.setTimeout(420_000);
  await page.route('**/fakecam.webm', (r) => r.fulfill({ path: CLIP, contentType: 'video/webm' }));
  return start(page, '?clip=fakecam.webm&clipfps=30&delegate=cpu&trace=1' + extra);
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

test('detects the swing in the stepped synthetic clip with real pose, shows tempo and the slow-mo replay', async ({ page }) => {
  const errors = await startClip(page, process.env.POSEMODE ? '&posemode=' + process.env.POSEMODE : '');
  // the clip loops every 6 s with one swing (true tempo 3.0:1)
  await expect.poll(async () => ((await dbg(page)) as unknown as { shots?: unknown[] }).shots?.length ?? 0, { timeout: 360_000 }).toBeGreaterThan(0);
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
  // Headless Chromium runs CPU pose at 15-30 fps with dropped frames: a loose bound here
  // (measured 3.03-3.36 with per-frame pose); the unit tests check the timing logic tightly.
  expect(s.tempo).toBeGreaterThan(2.4);
  expect(s.tempo).toBeLessThan(3.8);
  // events carry the capture-to-pose latency (about 80 ms here); impact must be within 0.12 s
  expect(Math.abs(ct('impact') - 3.4)).toBeLessThan(0.12);
  await expect(page.getByTestId('metrics')).toContainText('Tempo');
  await page.getByTestId('shot-panel').getByRole('button', { name: 'Replay' }).click();
  await expect(page.getByTestId('replay')).toBeVisible();
  expect(errors).toEqual([]);
});

test('fits the mat with OpenCV.js in the browser and finds the divot of the synthetic swing', async ({ page }) => {
  const truth = JSON.parse(readFileSync(join(import.meta.dirname, '../../.cache/fakecam.truth.json'), 'utf8'));
  const errors = await startClip(page);
  await expect.poll(async () => ((await dbg(page)) as unknown as { mat?: unknown }).mat ?? null, { timeout: 120_000 }).not.toBeNull();
  const m = ((await dbg(page)) as unknown as { mat: { corners: { x: number; y: number }[]; pxPerCm: number; fitMs: number } }).mat;
  const cornerErr = Math.max(...m.corners.map((p, i) => Math.hypot(p.x - truth.matCorners[i].x, p.y - truth.matCorners[i].y)));
  await expect.poll(async () => ((await dbg(page)) as unknown as { shots?: unknown[] }).shots?.length ?? 0, { timeout: 360_000 }).toBeGreaterThan(0);
  const shot = ((await dbg(page)) as unknown as { shots: { divot: { found: boolean; centroidCm: { x: number; y: number }; pathDeg: number; lowPointCm: number; faceDeg: number } | null }[] }).shots[0];
  const d = shot.divot!;
  console.log(
    `mat: max corner error ${cornerErr.toFixed(2)} px at ${m.pxPerCm.toFixed(1)} px/cm (fit ${m.fitMs.toFixed(0)} ms); ` +
      `divot: found ${d.found}, centroid (${d.centroidCm?.x.toFixed(1)}, ${d.centroidCm?.y.toFixed(1)}) cm (true ${truth.divot.cx}, ${truth.divot.cy}), path ${d.pathDeg?.toFixed(1)} deg (true ${truth.divot.angleDeg}), low point ${d.lowPointCm?.toFixed(1)} cm`,
  );
  expect(cornerErr).toBeLessThan(3);
  expect(d.found).toBe(true);
  expect(Math.hypot(d.centroidCm.x - truth.divot.cx, d.centroidCm.y - truth.divot.cy)).toBeLessThan(1.5);
  expect(Math.abs(d.pathDeg - truth.divot.angleDeg)).toBeLessThan(3);
  await expect(page.getByTestId('divot')).toBeVisible();
  expect(errors).toEqual([]);
});

test('turns the swing into a ball flight: clubhead speed from the frames, launch, RK4 carry, 3D range', async ({ page }) => {
  const errors = await startClip(page);
  await expect.poll(async () => ((await dbg(page)) as unknown as { shots?: unknown[] }).shots?.length ?? 0, { timeout: 360_000 }).toBeGreaterThan(0);
  const s = ((await dbg(page)) as unknown as {
    shots: { club: string; speedSource: string; speedSightings: number; clubSpeedMps: number; carryM: number; offlineM: number; strike: string; launch: { ballSpeedMps: number; vlaDeg: number; hlaDeg: number; spinAxisDeg: number } }[];
  }).shots[0];
  // the synthetic swing is slow: its clubhead crosses the mat at about 7.9 m/s (generator geometry)
  console.log(
    `flight: ${s.club}, speed ${s.clubSpeedMps.toFixed(1)} m/s from ${s.speedSource} (${s.speedSightings} sightings, truth 7.9), ` +
      `ball ${s.launch.ballSpeedMps.toFixed(1)} m/s at ${s.launch.vlaDeg.toFixed(1)} deg, HLA ${s.launch.hlaDeg.toFixed(1)}, axis ${s.launch.spinAxisDeg.toFixed(1)}, ` +
      `strike ${s.strike}, carry ${s.carryM.toFixed(1)} m, offline ${s.offlineM.toFixed(1)} m`,
  );
  expect(s.club).toBe('7i');
  expect(s.speedSource).toBe('clubhead');
  expect(Math.abs(s.clubSpeedMps - 7.9) / 7.9).toBeLessThan(0.3);
  expect(s.strike).toBe('pure');
  expect(s.carryM).toBeGreaterThan(1);
  await expect(page.getByTestId('shot-numbers')).toContainText('Carry');
  await expect(page.getByTestId('metrics')).toContainText('yd');
  // the WebGL range drew something that is not just sky
  const colours = await page.getByTestId('range-canvas').evaluate((c) => {
    const u = (c as HTMLCanvasElement).toDataURL('image/png');
    return u.length;
  });
  expect(colours).toBeGreaterThan(5000);
  expect(errors).toEqual([]);
});
