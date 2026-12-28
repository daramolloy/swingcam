// Clubhead speed estimates (all labelled estimates in the UI).
//
// 1. Clubhead track: in the frames around impact, the clubhead is the dark thing that was not
//    on the mat band in the "before" frame (the club was up at takeaway). Its centroid in each
//    frame is mapped to mat centimetres with the mat homography (the head is on the mat at
//    impact), and the speed is the displacement between neighbouring sightings over their time.
// 2. Wrist fallback: peak lead-wrist speed x a typical hand-to-head speed ratio, in metres from
//    the golfer's height.
// Per-club calibration (a multiplier the user sets from a known carry) goes on top of either.
import { applyH, homographyFrom4, invertH, matRectCm, type Pt } from './homography.ts';
import { cmPerTorso } from './scale.ts';

export type GrayFrame = { t: number; gray: Uint8Array; width: number; height: number };

/** Clubhead speed over hand speed at impact for typical amateur and tour swings. */
export const HAND_TO_HEAD = 4.0;

export function toGray(img: { width: number; height: number; data: Uint8ClampedArray }): Uint8Array {
  const out = new Uint8Array(img.width * img.height);
  const d = img.data;
  for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = (77 * d[i] + 150 * d[i + 1] + 29 * d[i + 2]) >> 8;
  return out;
}

export type ClubheadEstimate = { speedMps: number | null; sightings: number; points: { t: number; cm: Pt }[] };

export function clubheadSpeedFromFrames(frames: GrayFrame[], before: Uint8Array, corners: Pt[], matWcm: number, matDcm: number, impactT: number): ClubheadEstimate {
  if (!frames.length) return { speedMps: null, sightings: 0, points: [] };
  const { width: W, height: H } = frames[0];
  const Hi = invertH(homographyFrom4(matRectCm(matWcm, matDcm), corners));
  // band: the mat's rows (from a little above the far edge to the near edge), the full width
  const ys = corners.map((p) => p.y);
  const matH = Math.max(...ys) - Math.min(...ys);
  const y0 = Math.max(0, Math.floor(Math.min(...ys) - 0.15 * matH));
  const y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
  const points: { t: number; cm: Pt }[] = [];
  const minPix = Math.max(6, Math.round((W * H) / 40000));
  for (const f of frames) {
    if (Math.abs(f.t - impactT) > 0.12) continue;
    let sx = 0, sy = 0, n = 0;
    for (let y = y0; y <= y1; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        // darker than before by a clear margin (the clubhead), not brighter (shaft, divot)
        if (before[i] - f.gray[i] > 50) {
          sx += x; sy += y; n++;
        }
      }
    if (n < minPix) continue;
    points.push({ t: f.t, cm: applyH(Hi, { x: sx / n + 0.5, y: sy / n + 0.5 }) });
  }
  // the approach pair: the two sightings that end at the one nearest the impact (the head is
  // fully in view there; at the band edges it is cut off and its centroid jumps). Not the pair
  // centred on impact: after the ball the head slows in the turf and turns up out of the target
  // line, and pose smoothing moves the impact time by a fraction of a frame, which flipped the
  // choice to the slow pair after impact.
  let best: number | null = null;
  let bestGap = Infinity;
  for (let i = 1; i < points.length; i++) {
    const dt = points[i].t - points[i - 1].t;
    if (dt <= 0 || dt > 0.07) continue;
    // along the target line only: off the ground, the head maps to a false depth on the mat plane
    const v = Math.abs(points[i].cm.x - points[i - 1].cm.x) / 100 / dt;
    const gap = Math.abs(points[i].t - impactT);
    if (v >= 3 && v <= 75 && gap < bestGap) {
      best = v;
      bestGap = gap;
    }
  }
  return { speedMps: best, sightings: points.length, points };
}

/** Wrist fallback: peak lead-wrist speed (torso units per second) -> clubhead m/s. */
export function wristClubSpeed(handSpeedTorsoPerS: number, heightCm: number): number {
  return (handSpeedTorsoPerS * cmPerTorso(heightCm)) / 100 * HAND_TO_HEAD;
}
