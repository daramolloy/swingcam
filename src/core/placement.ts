// Is the camera face-on (the screen faces the golfer's chest, the ball flies across the
// picture) or down the target line (the ball flies towards or away from the camera)? Down the
// line, the swing detector sees almost nothing: the hands move in depth. Three signs, from the
// last few seconds of pose and the mat fit (pure, no DOM):
//
//   shoulders   shoulder width against body height (nose to ankles): about 0.3 face-on,
//               under 0.14 side-on (the shoulders overlap)
//   hands       wrists moving mostly in depth (pose z) rather than across the picture
//   mat         the mat's long side (the target line) runs across the picture face-on; down the
//               line it runs into the picture, so the fitted quad is not much wider than tall
//
// A clear side-on body or a mat seen end-on is enough on its own; a borderline body counts with
// the hands moving in depth.

export const PLACEMENT_SENTENCE = 'Face-on: the screen faces your chest; the ball flies across the picture, not towards it.';

type Lm = { x: number; y: number; z?: number; visibility?: number };
type Pt = { x: number; y: number };

export type Placement = {
  /** 'unknown' until there are enough frames with the golfer in view */
  verdict: 'face-on' | 'down-the-line' | 'unknown';
  reason: string;
  /** median shoulder width / body height */
  shoulderRatio: number | null;
  /** wrist depth range / sideways range over the window, while the hands moved */
  depthRatio: number | null;
  /** fitted mat width / height in the picture (long side across the picture: large) */
  matRatio: number | null;
};

export const SIDE_ON_SHOULDERS = 0.14;
export const BORDERLINE_SHOULDERS = 0.19;
export const DEPTH_MOVES = 1.5;
export const END_ON_MAT = 2.0;
const WINDOW_S = 4;
const MIN_SAMPLES = 20;

const vis = (p: Lm | undefined) => !!p && (p.visibility ?? 1) > 0.5;
const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};
const d = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Fitted mat corners (TL, TR, BR, BL, image px) -> mean width / mean height. */
export function matAspect(c: Pt[] | null | undefined): number | null {
  if (!c || c.length !== 4) return null;
  const w = (d(c[0], c[1]) + d(c[3], c[2])) / 2, h = (d(c[0], c[3]) + d(c[1], c[2])) / 2;
  return h > 0 ? w / h : null;
}

export class PlacementCheck {
  private s: { t: number; shoulder: number; wx: number; wz: number }[] = [];

  /** aspect = frame width / height (normalized x and y are not the same length) */
  push(t: number, lm: Lm[] | null, aspect: number) {
    while (this.s.length && this.s[0].t < t - WINDOW_S) this.s.shift();
    if (!lm || !vis(lm[11]) || !vis(lm[12]) || !vis(lm[0]) || !vis(lm[27]) || !vis(lm[28])) return;
    const height = (lm[27].y + lm[28].y) / 2 - lm[0].y;
    if (height <= 0.05) return;
    const shoulder = (Math.abs(lm[11].x - lm[12].x) * aspect) / height;
    const wx = ((lm[15].x + lm[16].x) / 2) * aspect, wz = ((lm[15].z ?? 0) + (lm[16].z ?? 0)) / 2;
    this.s.push({ t, shoulder, wx, wz });
  }

  reset() {
    this.s = [];
  }

  verdict(matCorners?: Pt[] | null): Placement {
    const matRatio = matAspect(matCorners);
    const n = this.s.length;
    const shoulderRatio = n >= MIN_SAMPLES ? median(this.s.map((x) => x.shoulder)) : null;
    let depthRatio: number | null = null;
    if (n >= MIN_SAMPLES) {
      const xs = this.s.map((x) => x.wx), zs = this.s.map((x) => x.wz);
      const xr = Math.max(...xs) - Math.min(...xs), zr = Math.max(...zs) - Math.min(...zs);
      // only when the hands really moved (a swing or a waggle), else both are pose jitter
      if (Math.max(xr, zr) > 0.15) depthRatio = zr / Math.max(xr, 1e-3);
    }
    const f2 = (v: number) => v.toFixed(2);
    if (matRatio !== null && matRatio < END_ON_MAT)
      return { verdict: 'down-the-line', reason: `the mat runs into the picture (width/height ${f2(matRatio)})`, shoulderRatio, depthRatio, matRatio };
    if (shoulderRatio !== null && shoulderRatio < SIDE_ON_SHOULDERS)
      return { verdict: 'down-the-line', reason: `you are seen side-on (shoulders ${f2(shoulderRatio)} of your height)`, shoulderRatio, depthRatio, matRatio };
    if (shoulderRatio !== null && shoulderRatio < BORDERLINE_SHOULDERS && depthRatio !== null && depthRatio > DEPTH_MOVES)
      return { verdict: 'down-the-line', reason: `your hands move towards the camera (depth ${f2(depthRatio)}× sideways)`, shoulderRatio, depthRatio, matRatio };
    if (shoulderRatio === null) return { verdict: 'unknown', reason: 'step into view, head to feet', shoulderRatio, depthRatio, matRatio };
    return { verdict: 'face-on', reason: 'face-on', shoulderRatio, depthRatio, matRatio };
  }
}
