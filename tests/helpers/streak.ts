// Motion-blurred synthetic frames: the shutter stays open for `exposureS`, so the frame is the
// average of sub-frame renders over [t - exposureS, t]. The clubhead becomes a streak.
import { applyH, homographyFrom4, invertH, matRectCm, type Pt } from '../../src/core/homography.ts';
import { DEFAULT_SWING, defaultMatCorners, drawFigure, drawFloor, drawMat, figurePose, fillCircle, makeImage, rng, type RGBA, type SwingScript } from './synth.ts';

/** A fast swing (real clubhead speeds on the synthetic golfer's scale): short downswing. */
export const fastSwing = (downswingS: number, fps: number): SwingScript => ({ ...DEFAULT_SWING, fps, tTop: DEFAULT_SWING.tImpact - downswingS });

export function background(W: number, H: number, seed = 1): RGBA {
  const img = makeImage(W, H);
  const rand = rng(seed);
  drawFloor(img, rand);
  drawMat(img, { width: W, height: H, corners: defaultMatCorners(W, H), matCm: { w: 60, d: 30 } }, rand);
  return img;
}

/** Frame ending at time t with the shutter open for exposureS (N sub-frames), plus sensor noise. */
export function blurredFrame(bg: RGBA, s: SwingScript, t: number, exposureS: number, N = 24, noise = 3, seed = 5): RGBA {
  const W = bg.width, H = bg.height;
  const acc = new Float32Array(bg.data.length);
  const tmp = makeImage(W, H);
  for (let k = 0; k < N; k++) {
    const tk = t - exposureS + ((k + 0.5) / N) * exposureS;
    tmp.data.set(bg.data);
    drawFigure(tmp, figurePose(s, tk, W, H));
    for (let i = 0; i < acc.length; i++) acc[i] += tmp.data[i];
  }
  const out = makeImage(W, H);
  const rand = rng(seed + Math.round(t * 1000));
  for (let i = 0; i < acc.length; i += 4) {
    const n = (rand() + rand() + rand() - 1.5) * 2 * noise;
    out.data[i] = acc[i] / N + n;
    out.data[i + 1] = acc[i + 1] / N + n;
    out.data[i + 2] = acc[i + 2] / N + n;
    out.data[i + 3] = 255;
  }
  return out;
}

/** True clubhead speed along the target line (mat plane), m/s, at time t. */
export function truthSpeed(s: SwingScript, t: number, W: number, H: number): number {
  const Hi = invertH(homographyFrom4(matRectCm(60, 30), defaultMatCorners(W, H)));
  const p = (tt: number) => applyH(Hi, figurePose(s, tt, W, H).clubHead);
  const dt = 1e-4;
  return Math.abs(p(t).x - p(t - dt).x) / dt / 100;
}

/** Mean clubhead speed along the target line over the exposure window ending at t, m/s. */
export function truthMeanSpeed(s: SwingScript, t: number, exposureS: number, W: number, H: number): number {
  const Hi = invertH(homographyFrom4(matRectCm(60, 30), defaultMatCorners(W, H)));
  const u = (tt: number) => applyH(Hi, figurePose(s, tt, W, H).clubHead).x;
  return Math.abs(u(t) - u(t - exposureS)) / exposureS / 100;
}

/** A realistic clubhead arc over the mat: radius R cm, lowest at the ball (u = ballU, mid-depth),
 *  speed v m/s along the arc, impact at t = 0; the head is a dark 10 x 4 cm ellipse. Image
 *  heights use the mat's px/cm (face-on camera). */
export type Sweep = { speedMps: number; radiusCm?: number; ballU?: number; headCm?: { w: number; h: number }; dir?: 1 | -1; /** mat corners in the frame (default: defaultMatCorners of the frame) */ corners?: Pt[] };

export function sweepHead(sw: Sweep, t: number, corners = sw.corners ?? defaultMatCorners(640, 360)) {
  const R = sw.radiusCm ?? 150, ball = sw.ballU ?? 30, dir = sw.dir ?? 1;
  const phi = (sw.speedMps * 100 * t) / R;
  const u = ball + dir * R * Math.sin(phi), z = R * (1 - Math.cos(phi));
  const Hm = homographyFrom4(matRectCm(60, 30), corners);
  const g = applyH(Hm, { x: u, y: 15 });
  const g2 = applyH(Hm, { x: u + 1, y: 15 });
  const ppc = Math.hypot(g2.x - g.x, g2.y - g.y);
  return { u, z, x: g.x, y: g.y - z * ppc, ppc };
}

export function sweepFrame(bg: RGBA, sw: Sweep, tEnd: number, exposureS: number, N = 32, noise = 3, seed = 5): RGBA {
  const W = bg.width, H = bg.height;
  const corners = sw.corners ?? defaultMatCorners(W, H);
  const acc = new Float32Array(bg.data.length);
  const tmp = makeImage(W, H);
  const hc = sw.headCm ?? { w: 10, h: 4 };
  for (let k = 0; k < N; k++) {
    const tk = tEnd - exposureS + ((k + 0.5) / N) * exposureS;
    tmp.data.set(bg.data);
    const p = sweepHead(sw, tk, corners);
    fillCircle(tmp, { x: p.x, y: p.y - (hc.h / 2) * p.ppc }, (hc.w / 2) * p.ppc, [22, 22, 26], (hc.h / 2) * p.ppc);
    for (let i = 0; i < acc.length; i++) acc[i] += tmp.data[i];
  }
  const out = makeImage(W, H);
  const rand = rng(seed + Math.round(tEnd * 100000));
  for (let i = 0; i < acc.length; i += 4) {
    const n = (rand() + rand() + rand() - 1.5) * 2 * noise;
    out.data[i] = acc[i] / N + n;
    out.data[i + 1] = acc[i + 1] / N + n;
    out.data[i + 2] = acc[i + 2] / N + n;
    out.data[i + 3] = 255;
  }
  return out;
}

/** Mean along-target speed of the sweep over the exposure ending at tEnd, m/s. */
export const sweepTruth = (sw: Sweep, tEnd: number, exposureS: number) => Math.abs(sweepHead(sw, tEnd).u - sweepHead(sw, tEnd - exposureS).u) / exposureS / 100;
