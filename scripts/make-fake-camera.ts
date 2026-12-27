// Generate the synthetic fake-camera clip for the headless tests:
//   .cache/fakecam.y4m         raw YUV 4:2:0 video Chromium plays as the webcam
//                              (--use-file-for-fake-video-capture), looping
//   .cache/fakecam.truth.json  per-frame ground truth (pose landmarks, club head, mat corners, divot)
//   .cache/fakecam-*.png       a few frames to look at
// A rendered golfer (filled body, face, club) swings over a green mat; from impact on
// part of the mat is brushed white (the divot). Run: node scripts/make-fake-camera.ts [fps]
import { mkdirSync, openSync, writeSync, closeSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_SWING, FAKE_DIVOT, defaultMatCorners, renderFakeFrame } from '../tests/helpers/synth.ts';
import { encodePng } from '../tests/helpers/png.ts';

const W = 640, H = 360;
const fps = Number(process.argv[2] ?? DEFAULT_SWING.fps);
const script = { ...DEFAULT_SWING, fps };
const out = join(import.meta.dirname, '..', '.cache');
mkdirSync(out, { recursive: true });
const n = Math.round(script.tEnd * fps);
const fd = openSync(join(out, 'fakecam.y4m'), 'w');
writeSync(fd, `YUV4MPEG2 W${W} H${H} F${fps}:1 Ip A1:1 C420jpeg\n`);
const truth: unknown[] = [];
const Y = new Uint8Array(W * H), U = new Uint8Array((W / 2) * (H / 2)), V = new Uint8Array((W / 2) * (H / 2));
for (let i = 0; i < n; i++) {
  const f = renderFakeFrame(i, W, H, script);
  const d = f.img.data;
  for (let p = 0; p < W * H; p++) {
    const r = d[p * 4], g = d[p * 4 + 1], b = d[p * 4 + 2];
    Y[p] = Math.max(0, Math.min(255, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
  }
  for (let y = 0; y < H / 2; y++)
    for (let x = 0; x < W / 2; x++) {
      let r = 0, g = 0, b = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const p = ((2 * y + dy) * W + 2 * x + dx) * 4;
        r += d[p] / 4; g += d[p + 1] / 4; b += d[p + 2] / 4;
      }
      U[y * (W / 2) + x] = Math.max(0, Math.min(255, Math.round(128 - 0.168736 * r - 0.331264 * g + 0.5 * b)));
      V[y * (W / 2) + x] = Math.max(0, Math.min(255, Math.round(128 + 0.5 * r - 0.418688 * g - 0.081312 * b)));
    }
  writeSync(fd, 'FRAME\n');
  writeSync(fd, Y);
  writeSync(fd, U);
  writeSync(fd, V);
  truth.push({ i, t: f.t, afterImpact: f.afterImpact, landmarks: f.pose.landmarks.map((l) => [+l.x.toFixed(5), +l.y.toFixed(5)]), clubHead: f.pose.clubHead });
  if ([10, 40, Math.round(script.tTop * fps), Math.round(script.tImpact * fps), Math.round(script.tFinish * fps)].includes(i))
    writeFileSync(join(out, `fakecam-${String(i).padStart(3, '0')}.png`), encodePng(f.img));
}
closeSync(fd);
writeFileSync(join(out, 'fakecam.truth.json'), JSON.stringify({ width: W, height: H, fps, frames: n, script, matCorners: defaultMatCorners(W, H), matCm: { w: 60, d: 30 }, divot: FAKE_DIVOT, truth }));
console.log(`fake camera: ${n} frames ${W}x${H} @ ${fps} fps -> ${join(out, 'fakecam.y4m')}`);
