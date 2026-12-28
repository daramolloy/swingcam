// Divot analysis from two frames of the mat: before (takeaway) and after (impact + 0.5 s).
// Both are warped to a top-down rectangle (8 px per cm), the excess-green chromaticity
// (G / (R + G + B) - 1/3, which ignores exposure changes) is diffed, and the largest blob of
// "was green, is now white" is the brushed divot. minAreaRect gives its size and axis.
//
// Robustness (v2): the after map is first registered to the before map (integer shift of up to
// SHIFT_PX top-down px, camera shake), a margin along the mat edges is ignored, and detection runs
// on the brush density (the green drop box-blurred over about 0.9 cm), so sparse or half-turned
// fibres still add up. The threshold adapts to the noise (median + 8 robust sigma of the density
// over the mat), and the blob is cut at half of its own plateau density, which keeps its length
// and width right whatever share of the fibres was brushed.
//
// Mat coordinates (cm): u along the mat's long side (image left to right), v from the far edge
// (golfer's side) towards the camera. side = +1 for a right-hander (target = +u), -1 for a
// left-hander. Angles are positive towards +v (away from the golfer): an in-to-out path, an
// open face. All of this is an estimate from the brush marks, not a measurement of the club.
import type { Pt } from '../core/homography.ts';
import { withScope, type CV } from './cv.ts';
import type { ImageLike, MatFit } from './matFit.ts';
import type { MatProfile } from './matProfile.ts';
import { boxBlur } from './illumination.ts';

export const TOPDOWN_PX_PER_CM = 8;

export type DivotOptions = {
  ballLineCm: number;
  handedness: 'right' | 'left';
  /** extra face cue from the wrists, degrees */
  wristCueDeg?: number;
  /** filled with the intermediate images when given (Pipeline debug view) */
  debug?: Partial<DivotDebug>;
};

/** The divot stage's intermediates, all top-down at TOPDOWN_PX_PER_CM. */
export type DivotDebug = {
  before: ImageLike;
  after: ImageLike;
  /** excess-green drop before - after per pixel */
  drop: Float32Array;
  /** raw threshold mask (before green enough and drop over the threshold) */
  raw: Uint8Array;
  /** after open 3x3 + close 5x5 */
  cleaned: Uint8Array;
  /** minAreaRect of the chosen blob, top-down px */
  boxPx: Pt[] | null;
  width: number;
  height: number;
  ppc: number;
  threshold: number;
  minExcessGreen: number;
  blobAreaCm2: number;
};

export type DivotResult = {
  found: boolean;
  centroidCm?: Pt;
  lengthCm?: number;
  widthCm?: number;
  areaCm2?: number;
  /** club path from the divot axis, degrees, + = in-to-out */
  pathDeg?: number;
  /** entry-edge skew relative to square, degrees, + = open */
  skewDeg?: number;
  /** estimated face angle relative to the target line, degrees, + = open */
  faceDeg?: number;
  /** divot centre ahead (+) or behind (-) the ball line, cm */
  lowPointCm?: number;
  /** minAreaRect corners in mat cm */
  boxCm?: Pt[];
  /** top-down view of the mat after the swing (RGBA) */
  topdown: ImageLike;
};

/** Warp the mat region of an RGBA frame to the top-down rectangle. */
export function warpTopDown(cv: CV, img: ImageLike, fit: MatFit, ppc = TOPDOWN_PX_PER_CM): ImageLike {
  const W = Math.round(fit.widthCm * ppc), H = Math.round(fit.depthCm * ppc);
  return withScope(cv, (s) => {
    const src = s.add(cv.matFromImageData(img));
    // corners are continuous image coordinates; pixel i covers [i, i + 1), OpenCV samples at its index
    const from = s.add(cv.matFromArray(4, 1, cv.CV_32FC2, fit.corners.flatMap((p) => [p.x - 0.5, p.y - 0.5])));
    const to = s.add(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, W, 0, W, H, 0, H]));
    const M = s.add(cv.getPerspectiveTransform(from, to));
    const dst = s.mat();
    cv.warpPerspective(src, dst, M, new cv.Size(W, H), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
    return { width: W, height: H, data: new Uint8ClampedArray(dst.data) };
  });
}

function excessGreen(img: ImageLike): Float32Array {
  const out = new Float32Array(img.width * img.height);
  const d = img.data;
  for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = d[i + 1] / (d[i] + d[i + 1] + d[i + 2] + 1) - 1 / 3;
  return out;
}

const DEG = 180 / Math.PI;

/** Largest camera shake searched when registering the after frame, top-down px (0.375 cm). */
export const SHIFT_PX = 3;
/** Ignored band along the mat edges, cm (edge pixels flip between mat and floor on any shake). */
export const EDGE_MARGIN_CM = 0.6;
/** Smallest density threshold (excess-green drop averaged over the blur window). */
export const MIN_DENSITY = 0.02;
/** Smallest divot, cm2 (lint, tee bits and ball marks are smaller). */
export const MIN_AREA_CM2 = 4;

/** Integer shift (dx, dy) of `a` that best matches `b` (sum of absolute differences). */
export function registerShift(b: Float32Array, a: Float32Array, W: number, H: number, R = SHIFT_PX): { dx: number; dy: number } {
  let best = { dx: 0, dy: 0 }, bestSad = Infinity, zeroSad = Infinity;
  for (let dy = -R; dy <= R; dy++)
    for (let dx = -R; dx <= R; dx++) {
      let sad = 0;
      for (let y = R; y < H - R; y++) {
        const rb = y * W, ra = (y + dy) * W + dx;
        for (let x = R; x < W - R; x++) sad += Math.abs(b[rb + x] - a[ra + x]);
      }
      if (dx === 0 && dy === 0) zeroSad = sad;
      if (sad < bestSad) { bestSad = sad; best = { dx, dy }; }
    }
  // keep still frames still: only move for a clear improvement
  return bestSad < 0.97 * zeroSad ? best : { dx: 0, dy: 0 };
}

/** 255 where the mat was brushed (see the header). */
export function brushMask(eb: Float32Array, eaRaw: Float32Array, W: number, H: number, profile: MatProfile, ppc = TOPDOWN_PX_PER_CM): Uint8Array {
  const { dx, dy } = registerShift(eb, eaRaw, W, H);
  const m = Math.round(EDGE_MARGIN_CM * ppc);
  const drop = new Float32Array(W * H);
  for (let y = m; y < H - m; y++)
    for (let x = m; x < W - m; x++) {
      const i = y * W + x;
      const xa = x + dx, ya = y + dy;
      if (xa < 0 || ya < 0 || xa >= W || ya >= H) continue;
      if (eb[i] > profile.minExcessGreen) drop[i] = Math.max(0, eb[i] - eaRaw[ya * W + xa]);
    }
  const D = boxBlur(drop, W, H, Math.max(1, Math.round(0.3 * ppc)));
  // noise level of the density over the mat interior
  const vals: number[] = [];
  for (let y = m; y < H - m; y += 3) for (let x = m; x < W - m; x += 3) vals.push(D[y * W + x]);
  vals.sort((p, q) => p - q);
  const med = vals[vals.length >> 1] ?? 0;
  const mad = (vals.map((v) => Math.abs(v - med)).sort((p, q) => p - q)[vals.length >> 1] ?? 0) * 1.4826;
  const T = Math.max(MIN_DENSITY, med + 8 * mad);
  // plateau of the strongest brushed region: cut at half of it
  const hot: number[] = [];
  for (let i = 0; i < D.length; i++) if (D[i] > T) hot.push(D[i]);
  const mask = new Uint8Array(W * H);
  if (!hot.length) return mask;
  hot.sort((p, q) => p - q);
  const plateau = hot[Math.floor(0.9 * (hot.length - 1))];
  const cut = Math.max(T, 0.5 * plateau);
  for (let i = 0; i < D.length; i++) if (D[i] > cut) mask[i] = 255;
  return mask;
}

export function analyzeDivot(cv: CV, before: ImageLike, after: ImageLike, fit: MatFit, profile: MatProfile, opts: DivotOptions): DivotResult {
  const ppc = TOPDOWN_PX_PER_CM;
  const b = warpTopDown(cv, before, fit, ppc);
  const a = warpTopDown(cv, after, fit, ppc);
  const W = a.width, H = a.height;
  const eb = excessGreen(b), ea = excessGreen(a);
  const mask = brushMask(eb, ea, W, H, profile, ppc);
  const dbg = opts.debug;
  if (dbg) {
    const drop = new Float32Array(W * H);
    for (let i = 0; i < drop.length; i++) drop[i] = eb[i] - ea[i];
    Object.assign(dbg, { before: b, after: a, drop, raw: mask.slice(), width: W, height: H, ppc, threshold: profile.divotDrop, minExcessGreen: profile.minExcessGreen, boxPx: null, blobAreaCm2: 0 });
  }
  const side = opts.handedness === 'right' ? 1 : -1;

  return withScope(cv, (s) => {
    const m = s.mat(H, W, cv.CV_8UC1);
    m.data.set(mask);
    const k3 = s.add(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
    const k5 = s.add(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(5, 5)));
    cv.morphologyEx(m, m, cv.MORPH_OPEN, k3);
    cv.morphologyEx(m, m, cv.MORPH_CLOSE, k5);
    if (dbg) dbg.cleaned = new Uint8Array(m.data);
    const contours = s.add(new cv.MatVector());
    const hier = s.mat();
    cv.findContours(m, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
    let best = -1, bestArea = 0;
    for (let i = 0; i < contours.size(); i++) {
      const c = s.add(contours.get(i));
      const ar = cv.contourArea(c);
      if (ar > bestArea) { bestArea = ar; best = i; }
    }
    const areaCm2 = bestArea / (ppc * ppc);
    if (dbg) dbg.blobAreaCm2 = best < 0 ? 0 : areaCm2;
    if (best < 0 || areaCm2 < MIN_AREA_CM2) return { found: false, topdown: a };
    const cnt = s.add(contours.get(best));
    const mo = cv.moments(cnt, false);
    const c = { x: mo.m10 / mo.m00, y: mo.m01 / mo.m00 };
    const rr = cv.minAreaRect(cnt);
    const box = (cv.RotatedRect.points(rr) as Pt[]).map((p) => ({ x: p.x, y: p.y }));
    if (dbg) dbg.boxPx = box;
    // long edge of the box = divot axis
    const e1 = { x: box[1].x - box[0].x, y: box[1].y - box[0].y };
    const e2 = { x: box[2].x - box[1].x, y: box[2].y - box[1].y };
    const l1 = Math.hypot(e1.x, e1.y), l2 = Math.hypot(e2.x, e2.y);
    const major = l1 >= l2 ? e1 : e2;
    const lengthPx = Math.max(l1, l2), widthPx = Math.min(l1, l2);
    let d = { x: major.x / lengthPx, y: major.y / lengthPx };
    if (d.x * side < 0) d = { x: -d.x, y: -d.y }; // point at the target
    const pathDeg = Math.atan2(d.y, d.x * side) * DEG;

    // Entry edge (the rear end, away from the target): for each line across the divot (central
    // 70 %), the rear-most brushed pixel; a Theil-Sen slope through those is the edge skew.
    const perp = { x: -d.y, y: d.x };
    // only the divot blob itself (other specks behind it would fake an edge)
    const blob = s.add(cv.Mat.zeros(H, W, cv.CV_8UC1));
    cv.drawContours(blob, contours, best, new cv.Scalar(255), -1);
    const md: Uint8Array = blob.data;
    const at = (al: number, ac: number) => {
      const x = Math.round(c.x + d.x * al + perp.x * ac), y = Math.round(c.y + d.y * al + perp.y * ac);
      return x >= 0 && y >= 0 && x < W && y < H && md[y * W + x] > 0;
    };
    const edge: { ac: number; al: number }[] = [];
    for (let ac = -0.35 * widthPx; ac <= 0.35 * widthPx; ac += 1) {
      for (let al = -0.8 * lengthPx; al < 0; al += 0.5) {
        if (at(al, ac)) {
          edge.push({ ac, al });
          break;
        }
      }
    }
    const slopes: number[] = [];
    for (let i = 0; i < edge.length; i++)
      for (let j = i + 1; j < edge.length; j++) {
        const dac = edge[j].ac - edge[i].ac;
        if (Math.abs(dac) > 0.3 * widthPx) slopes.push((edge[j].al - edge[i].al) / dac);
      }
    slopes.sort((p, q) => p - q);
    let skewDeg = 0;
    if (slopes.length) {
      // Theil-Sen picks the inliers, least squares on them averages out the pixel staircase
      const k0 = slopes[slopes.length >> 1];
      const res = edge.map((e) => e.al - k0 * e.ac);
      const b0 = [...res].sort((p, q) => p - q)[res.length >> 1];
      const inl = edge.filter((_, i) => Math.abs(res[i] - b0) < 2);
      let sa = 0, sl = 0, saa = 0, sal = 0;
      for (const e of inl) { sa += e.ac; sl += e.al; saa += e.ac * e.ac; sal += e.ac * e.al; }
      const n = inl.length;
      const den = n * saa - sa * sa;
      const k = n > 4 && Math.abs(den) > 1e-9 ? (n * sal - sa * sl) / den : k0;
      skewDeg = Math.atan(-k) * DEG * side;
    }
    if (Math.abs(skewDeg) > 25) skewDeg = 0; // not a clean edge
    const centroidCm = { x: c.x / ppc, y: c.y / ppc };
    return {
      found: true,
      centroidCm,
      lengthCm: lengthPx / ppc,
      widthCm: widthPx / ppc,
      areaCm2,
      pathDeg,
      skewDeg,
      faceDeg: pathDeg + skewDeg + (opts.wristCueDeg ?? 0),
      lowPointCm: (centroidCm.x - opts.ballLineCm) * side,
      boxCm: box.map((p) => ({ x: p.x / ppc, y: p.y / ppc })),
      topdown: a,
    };
  });
}
