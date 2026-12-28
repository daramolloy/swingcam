// iPad report on main 3d2224c: the preview played live, but the per-frame path (frame source ->
// pose -> swing buffer) got one frame and stopped: Camera stage "no frames for 2146 s", probe
// 0.0 fps, frames received 1, no skeleton. Here the camera is a canvas.captureStream MediaStream
// whose picture changes every frame (like sensor noise), once as it is and once with the iOS
// behaviour imitated: rVFC fires once and never again, the decoded-frame counter stays 0 and
// currentTime does not move. The frame counter must keep rising and the Camera stage must judge
// from the frames pose took, with the numbers.
import { expect, test, type Page } from '../helpers/muted.ts';

type Debug = { camera: { frames: number; consumedFps: number }; pose: { frames: number; error: string }; video: { source: string }; errors: string[] };
type Stage = { id: string; status: string; reason: string; metrics: { label: string; value: string }[] };
const dbg = (page: Page) => page.evaluate(() => (window as unknown as { __swingcam: Debug }).__swingcam);
const stages = (page: Page) => page.evaluate(() => (window as unknown as { __swingcamPipeline?: { source: string; stages: Stage[] } }).__swingcamPipeline);

async function canvasCamera(page: Page, ios: boolean) {
  await page.addInitScript((imitateIos: boolean) => {
    const gum = async () => {
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 360;
      const g = c.getContext('2d')!;
      let n = 0;
      const draw = () => {
        n++;
        g.fillStyle = `hsl(${(n * 7) % 360} 40% 35%)`;
        g.fillRect(0, 0, 640, 360);
        g.fillStyle = '#fff';
        g.fillRect((n * 9) % 600, 150, 40, 60);
        g.font = '48px sans-serif';
        g.fillText(String(n), 20, 60);
      };
      draw();
      setInterval(draw, 1000 / 30);
      return c.captureStream(30);
    };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: gum, enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'canvas', label: 'canvas', groupId: 'c' }], addEventListener() {}, removeEventListener() {} },
    });
    if (!imitateIos) return;
    const V = HTMLVideoElement.prototype as HTMLVideoElement & { requestVideoFrameCallback?: (cb: VideoFrameRequestCallback) => number };
    const rvfc = V.requestVideoFrameCallback;
    let fired = false;
    if (rvfc)
      V.requestVideoFrameCallback = function (this: HTMLVideoElement, cb: VideoFrameRequestCallback) {
        if (fired) return 0; // never again after the first frame
        fired = true;
        return rvfc.call(this, cb);
      };
    Object.defineProperty(HTMLVideoElement.prototype, 'getVideoPlaybackQuality', { configurable: true, value: () => ({ totalVideoFrames: 0, droppedVideoFrames: 0, creationTime: 0 }) });
    const ct = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')!;
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
      configurable: true,
      get(this: HTMLMediaElement) { return this.srcObject ? 0 : ct.get!.call(this); },
      set(this: HTMLMediaElement, v: number) { ct.set!.call(this, v); },
    });
  }, ios);
}

for (const ios of [false, true]) {
  test(`frames keep reaching pose over 3 s from a canvas MediaStream${ios ? ' with iOS frame signals (rVFC once, frozen counters)' : ''}`, async ({ page, browserName }) => {
    await canvasCamera(page, ios);
    await page.goto('./?delegate=cpu');
    await page.getByRole('button', { name: /start camera/i }).click();
    await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
    if (ios) await expect.poll(async () => (await dbg(page)).video.source, { timeout: 30_000 }).toBe('timer');
    await expect.poll(async () => (await dbg(page)).camera.frames, { timeout: 60_000 }).toBeGreaterThan(10);
    // rising every second for 3 s, and pose gets those frames
    const seen: number[] = [];
    const posed: number[] = [];
    for (let i = 0; i < 4; i++) {
      if (i) await page.waitForTimeout(1000);
      const d = await dbg(page);
      seen.push(d.camera.frames);
      posed.push(d.pose.frames);
    }
    console.log(`[${browserName}${ios ? ' ios' : ''}] frames ${seen.join(' → ')}, pose frames ${posed.join(' → ')}, source ${(await dbg(page)).video.source}`);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThan(seen[i - 1]);
    // headless WebKit runs pose at about 4 fps on CPU, and pose blocks the loop: a few frames per second
    expect(seen[3] - seen[0]).toBeGreaterThanOrEqual(3);
    expect(posed[3]).toBeGreaterThan(posed[0]);

    // the Camera stage judges from those frames and shows the numbers
    await page.getByTestId('pipeline-button').click();
    await page.getByTestId('pipeline-source-live').click();
    await expect.poll(async () => (await stages(page))?.stages?.[0]?.reason ?? '', { timeout: 30_000 }).toMatch(/\d+ frames · [\d.]+ fps · last \d+ ms ago/);
    const cam = (await stages(page))!.stages[0];
    console.log(`[${browserName}${ios ? ' ios' : ''}] camera stage ${cam.status}: ${cam.reason}`);
    expect(cam.id).toBe('camera');
    expect(cam.status).not.toBe('red');
    expect(cam.metrics.map((m) => m.label)).toEqual(expect.arrayContaining(['Frames to pose', 'Pose frame rate', 'Last frame to pose']));
  });
}
