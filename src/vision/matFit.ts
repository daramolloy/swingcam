// Mat auto-fit: no tape, no tapping. Segment the mat colour (HSV thresholds, see matColor.ts),
// look at the largest blobs in turn, fit a quadrilateral to each (convex hull -> approxPolyDP,
// minAreaRect as a fallback) and keep the largest that is big enough, four-sided and not cut
// off by the frame edge; then refine each side with a least-squares line through its contour
// points and intersect the lines for sub-pixel corners. Gives the corners, the mat->image
// homography and the scale. fitMatDebug also returns the mask and why each blob was rejected.
import { applyH, homographyFrom4, invertH, matRectCm, orderCorners, pxPerCmAt, type H3, type Pt } from '../core/homography.ts';
import { withScope, type CV } from './cv.ts';
import type { MatProfile } from './matProfile.ts';
import { DEFAULT_MAT_COLOR, hsvMask, type MatColor } from './matColor.ts';

export type ImageLike = { width: number; height: number; data: Uint8ClampedArray };

export type MatFit = {
  /** image corners TL, TR, BR, BL (TL = far end, trail side for a right-hander) */
  corners: Pt[];
  matToImage: H3;
  imageToMat: H3;
  /** image px per cm at the mat centre */
  pxPerCm: number;
  areaPx: number;
  method: 'poly' | 'minAreaRect' | 'manual';
  widthCm: number;
  depthCm: number;
};

/** 255 where the pixel looks like green mat fibre. */
export function greenMask(img: ImageLike, p: MatProfile): Uint8Array {
  const { data, width, height } = img;
  const out = new Uint8Array(width * height);
  const minSum = p.minBrightness * 3;
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const s = r + g + b;
    if (s < minSum) continue;
    if (g / (s + 1) - 1 / 3 > p.minExcessGreen && g > r && g > b) out[j] = 255;
  }
  return out;
}

/** Build a MatFit from four image corners (any order) and the mat size. */
export function fitFromCorners(cornersAny: Pt[], widthCm: number, depthCm: number, method: MatFit['method'], areaPx = 0): MatFit {
  const corners = orderCorners(cornersAny);
  const matToImage = homographyFrom4(matRectCm(widthCm, depthCm), corners);
  return {
    corners,
    matToImage,
    imageToMat: invertH(matToImage),
    pxPerCm: pxPerCmAt(matToImage, { x: widthCm / 2, y: depthCm / 2 }),
    areaPx,
    method,
    widthCm,
    depthCm,
  };
}

type Line = { p: Pt; d: Pt }; // point + unit direction

function fitLine(pts: Pt[]): Line | null {
  if (pts.length < 5) return null;
  let mx = 0, my = 0;
  for (const p of pts) { mx += p.x; my += p.y; }
  mx /= pts.length; my /= pts.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) {
    const dx = p.x - mx, dy = p.y - my;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { p: { x: mx, y: my }, d: { x: Math.cos(ang), y: Math.sin(ang) } };
}

function intersect(a: Line, b: Line): Pt | null {
  const den = a.d.x * b.d.y - a.d.y * b.d.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((b.p.x - a.p.x) * b.d.y - (b.p.y - a.p.y) * b.d.x) / den;
  return { x: a.p.x + t * a.d.x, y: a.p.y + t * a.d.y };
}

/** Refine approximate corners with edge lines through the contour points of each side. */
function refineCorners(approx: Pt[], contour: Pt[]): Pt[] | null {
  const c = approx.reduce((s, p) => ({ x: s.x + p.x / 4, y: s.y + p.y / 4 }), { x: 0, y: 0 });
  const lines: Line[] = [];
  for (let k = 0; k < 4; k++) {
    const a = approx[k], b = approx[(k + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    const sel = contour.filter((p) => {
      const t = ((p.x - a.x) * ux + (p.y - a.y) * uy) / len;
      const dist = Math.abs(-(p.x - a.x) * uy + (p.y - a.y) * ux);
      return t > 0.08 && t < 0.92 && dist < 4;
    });
    const L = fitLine(sel);
    if (!L) return null;
    // contour points are centres of the mat's boundary pixels: the true edge is half a pixel out
    const nx = -L.d.y, ny = L.d.x;
    const side = Math.sign((L.p.x - c.x) * nx + (L.p.y - c.y) * ny) || 1;
    lines.push({ p: { x: L.p.x + side * 0.5 * nx, y: L.p.y + side * 0.5 * ny }, d: L.d });
  }
  const out: Pt[] = [];
  for (let k = 0; k < 4; k++) {
    const p = intersect(lines[(k + 3) % 4], lines[k]);
    if (!p) return null;
    out.push(p);
  }
  // reject wild refinements
  for (let k = 0; k < 4; k++) if (Math.hypot(out[k].x - approx[k].x, out[k].y - approx[k].y) > 15) return null;
  return out;
}

export type FitCandidate = {
  areaPx: number;
  areaPct: number;
  /** convex hull of the blob (image px), for drawing */
  hull: Pt[];
  /** the 4-gon fitted to it, if any */
  quad: Pt[] | null;
  /** blob area / 4-gon area */
  fill: number;
  /** blob area / convex hull area */
  solidity: number;
  /** share of the outline on the frame border */
  borderShare: number;
  status: 'chosen' | 'rejected' | 'not used';
  reason: string;
};

export type FitDebug = {
  fit: MatFit | null;
  /** the mask after morphology (255 = mat colour), width x height */
  mask: Uint8Array;
  width: number;
  height: number;
  maskPct: number;
  color: MatColor;
  candidates: FitCandidate[];
  /** why no mat was found ('' when found) */
  reason: string;
};

/** A blob must fill this much of its fitted 4-gon, and of its convex hull, to count as a mat. */
export const MIN_FILL = 0.75;
export const MIN_SOLIDITY = 0.85;
/** More than this share of the outline on the frame border = the mat is cut off (a clipped
 *  corner is fine: the edge lines still meet there). */
export const MAX_BORDER_SHARE = 0.08;
const MAX_CANDIDATES = 6;

const polyArea = (p: Pt[]) => Math.abs(p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + q.x * r.y - r.x * q.y; }, 0)) / 2;

/** Find the mat in an RGBA frame. Returns null if no plausible mat is in view. */
export function fitMat(cv: CV, img: ImageLike, profile: MatProfile, color: MatColor = DEFAULT_MAT_COLOR): MatFit | null {
  return fitMatDebug(cv, img, profile, color).fit;
}

/** The fit with everything needed to see why it failed: mask, candidate blobs, reasons. */
export function fitMatDebug(cv: CV, img: ImageLike, profile: MatProfile, color: MatColor = DEFAULT_MAT_COLOR): FitDebug {
  const mask = hsvMask(img, color);
  const W = img.width, H = img.height, frame = W * H;
  return withScope(cv, (s) => {
    const m = s.mat(H, W, cv.CV_8UC1);
    m.data.set(mask);
    const k9 = s.add(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9)));
    const k3 = s.add(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
    // close bridges thin occluders (club shaft, cables); open drops speckle
    cv.morphologyEx(m, m, cv.MORPH_CLOSE, k9);
    cv.morphologyEx(m, m, cv.MORPH_OPEN, k3);
    const cleaned = new Uint8Array(m.data);
    let on = 0;
    for (let i = 0; i < cleaned.length; i++) if (cleaned[i]) on++;
    const contours = s.add(new cv.MatVector());
    const hier = s.mat();
    cv.findContours(m, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
    const blobs: { i: number; area: number }[] = [];
    for (let i = 0; i < contours.size(); i++) {
      const c = s.add(contours.get(i));
      const a = cv.contourArea(c);
      if (a >= 0.0005 * frame) blobs.push({ i, area: a });
    }
    blobs.sort((a, b) => b.area - a.area);
    const candidates: FitCandidate[] = [];
    let fit: MatFit | null = null;
    for (const b of blobs.slice(0, MAX_CANDIDATES)) {
      const cnt = s.add(contours.get(b.i));
      const hullM = s.mat();
      cv.convexHull(cnt, hullM, false, true);
      const hull: Pt[] = [];
      for (let i = 0; i < hullM.data32S.length; i += 2) hull.push({ x: hullM.data32S[i], y: hullM.data32S[i + 1] });
      const cand: FitCandidate = { areaPx: b.area, areaPct: (100 * b.area) / frame, hull, quad: null, fill: 0, solidity: 0, borderShare: 0, status: 'rejected', reason: '' };
      candidates.push(cand);
      if (fit) {
        cand.status = 'not used';
        cand.reason = 'smaller than the chosen mat';
        continue;
      }
      if (cand.areaPct < color.minAreaPct) {
        cand.reason = `too small (${cand.areaPct.toFixed(2)}% of the frame; minimum ${color.minAreaPct}%)`;
        continue;
      }
      const peri = cv.arcLength(hullM, true);
      let approx: Pt[] | null = null;
      for (let eps = 0.01 * peri; eps < 0.12 * peri; eps *= 1.3) {
        const ap = s.mat();
        cv.approxPolyDP(hullM, ap, eps, true);
        if (ap.rows === 4) {
          approx = [];
          for (let i = 0; i < 4; i++) approx.push({ x: ap.data32S[2 * i], y: ap.data32S[2 * i + 1] });
          break;
        }
        if (ap.rows < 4) break;
      }
      let method: MatFit['method'] = 'poly';
      if (!approx) {
        method = 'minAreaRect';
        approx = (cv.RotatedRect.points(cv.minAreaRect(cnt)) as Pt[]).map((p) => ({ x: p.x, y: p.y }));
      }
      const ordered = orderCorners(approx);
      cand.quad = ordered;
      cand.fill = b.area / Math.max(1, polyArea(ordered));
      cand.solidity = b.area / Math.max(1, polyArea(hull));
      const pts: Pt[] = [];
      let onBorder = 0;
      for (let i = 0; i < cnt.data32S.length; i += 2) {
        const x = cnt.data32S[i], y = cnt.data32S[i + 1];
        pts.push({ x, y });
        if (x <= 1 || y <= 1 || x >= W - 2 || y >= H - 2) onBorder++;
      }
      cand.borderShare = onBorder / Math.max(1, pts.length);
      if (cand.borderShare > MAX_BORDER_SHARE) {
        cand.reason = `cut off by the frame edge (${(100 * cand.borderShare).toFixed(0)}% of its outline; move the camera so the whole mat is in view)`;
        continue;
      }
      if (cand.fill < MIN_FILL || cand.solidity < MIN_SOLIDITY) {
        cand.reason = `not four-sided (fills ${(100 * cand.fill).toFixed(0)}% of its best 4-gon, needs ${100 * MIN_FILL}%; ${(100 * cand.solidity).toFixed(0)}% of its hull, needs ${100 * MIN_SOLIDITY}%)`;
        continue;
      }
      const refined = method === 'poly' ? refineCorners(ordered, pts) : null;
      fit = fitFromCorners(refined ?? ordered, profile.widthCm, profile.depthCm, method, b.area);
      cand.quad = fit.corners;
      cand.status = 'chosen';
      cand.reason = method === 'poly' ? 'four-sided, edges refined' : 'minAreaRect fallback';
    }
    const reason = fit ? '' : candidates.length ? `best blob ${candidates[0].reason}` : on ? 'only specks match the mat colour' : 'no pixels match the mat colour (adjust Mat colour in Settings, or tap the mat to learn it)';
    return { fit, mask: cleaned, width: W, height: H, maskPct: (100 * on) / frame, color, candidates, reason };
  });
}

/** Largest corner movement between two fits, in cm on the first fit's mat plane. */
export function matShiftCm(a: MatFit, b: MatFit): number {
  const rect = matRectCm(a.widthCm, a.depthCm);
  return Math.max(...b.corners.map((p, i) => {
    const q = applyH(a.imageToMat, p);
    return Math.hypot(q.x - rect[i].x, q.y - rect[i].y);
  }));
}
