// Mat auto-fit: no tape, no tapping. Segment the green mat (chromaticity), take the largest
// blob, fit a quadrilateral (convex hull -> approxPolyDP, minAreaRect as a fallback), then
// refine each side with a least-squares line through its contour points and intersect the
// lines for sub-pixel corners. Gives the corners, the mat->image homography and the scale.
import { applyH, homographyFrom4, invertH, matRectCm, orderCorners, pxPerCmAt, type H3, type Pt } from '../core/homography.ts';
import { withScope, type CV } from './cv.ts';
import type { MatProfile } from './matProfile.ts';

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

/** Find the mat in an RGBA frame. Returns null if no plausible mat is in view. */
export function fitMat(cv: CV, img: ImageLike, profile: MatProfile): MatFit | null {
  const mask = greenMask(img, profile);
  return withScope(cv, (s) => {
    const m = s.mat(img.height, img.width, cv.CV_8UC1);
    m.data.set(mask);
    const k9 = s.add(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9)));
    const k3 = s.add(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
    // close bridges thin occluders (club shaft, cables); open drops speckle
    cv.morphologyEx(m, m, cv.MORPH_CLOSE, k9);
    cv.morphologyEx(m, m, cv.MORPH_OPEN, k3);
    const contours = s.add(new cv.MatVector());
    const hier = s.mat();
    cv.findContours(m, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
    let best = -1, bestArea = 0;
    for (let i = 0; i < contours.size(); i++) {
      const c = s.add(contours.get(i));
      const a = cv.contourArea(c);
      if (a > bestArea) { bestArea = a; best = i; }
    }
    if (best < 0 || bestArea < 0.005 * img.width * img.height) return null;
    const cnt = s.add(contours.get(best));
    const pts: Pt[] = [];
    for (let i = 0; i < cnt.data32S.length; i += 2) pts.push({ x: cnt.data32S[i], y: cnt.data32S[i + 1] });
    const hull = s.mat();
    cv.convexHull(cnt, hull, false, true);
    const peri = cv.arcLength(hull, true);
    let approx: Pt[] | null = null;
    for (let eps = 0.01 * peri; eps < 0.12 * peri; eps *= 1.3) {
      const ap = s.mat();
      cv.approxPolyDP(hull, ap, eps, true);
      if (ap.rows === 4) {
        approx = [];
        for (let i = 0; i < 4; i++) approx.push({ x: ap.data32S[2 * i], y: ap.data32S[2 * i + 1] });
        break;
      }
      if (ap.rows < 4) break;
    }
    if (approx) {
      const ordered = orderCorners(approx);
      const refined = refineCorners(ordered, pts);
      return fitFromCorners(refined ?? ordered, profile.widthCm, profile.depthCm, 'poly', bestArea);
    }
    const rr = cv.minAreaRect(cnt);
    const box = cv.RotatedRect.points(rr) as Pt[];
    return fitFromCorners(box.map((p) => ({ x: p.x, y: p.y })), profile.widthCm, profile.depthCm, 'minAreaRect', bestArea);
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
