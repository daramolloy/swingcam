// Mat fit on real indoor floors and light: image transforms in front of fitMat (any version of
// it: they only change the pixels it sees) and a wrapper that fits each variant and keeps the
// fit whose quadrilateral best separates mat colour inside from no mat colour around it.
//
//   flattenIllumination  divide by a lightly blurred local brightness (shadows, dim rooms and
//                        exposure changes all come out at one brightness; colour ratios stay)
//   grayWorld            shades-of-grey white balance (warm tungsten or cool LED light)
//
// Runs at ADDRESS or on request, never per frame.
import { applyH } from '../core/homography.ts';
import type { CV } from './cv.ts';
import { fitMat, type ImageLike, type MatFit } from './matFit.ts';
import type { MatProfile } from './matProfile.ts';

const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/** Separable box blur of a float image, radius r (clamped at the borders). */
export function boxBlur(src: Float32Array, W: number, H: number, r: number): Float32Array {
  const tmp = new Float32Array(W * H), out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    let acc = 0;
    const row = y * W;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(W - 1, Math.max(0, x))];
    for (let x = 0; x < W; x++) {
      tmp[row + x] = acc / (2 * r + 1);
      acc += src[row + Math.min(W - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < W; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(H - 1, Math.max(0, y)) * W + x];
    for (let y = 0; y < H; y++) {
      out[y * W + x] = acc / (2 * r + 1);
      acc += tmp[Math.min(H - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x];
    }
  }
  return out;
}

export type FlattenOptions = { /** output brightness (luma) */ target: number; /** largest gain (noise in deep shadow) */ maxGain: number; /** blur radius as a share of the image width */ radius: number };
export const DEFAULT_FLATTEN: FlattenOptions = { target: 150, maxGain: 6, radius: 0.004 };

/** Every pixel scaled to about the same local brightness; hue and colour ratios unchanged. */
export function flattenIllumination(img: ImageLike, o: Partial<FlattenOptions> = {}): ImageLike {
  const { target, maxGain, radius } = { ...DEFAULT_FLATTEN, ...o };
  const { width: W, height: H, data } = img;
  const L = new Float32Array(W * H);
  for (let i = 0, j = 0; j < L.length; i += 4, j++) L[j] = luma(data[i], data[i + 1], data[i + 2]);
  const B = boxBlur(L, W, H, Math.max(1, Math.round(radius * W)));
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0, j = 0; j < L.length; i += 4, j++) {
    const k = Math.min(maxGain, target / Math.max(1, B[j]));
    out[i] = data[i] * k;
    out[i + 1] = data[i + 1] * k;
    out[i + 2] = data[i + 2] * k;
    out[i + 3] = 255;
  }
  return { width: W, height: H, data: out };
}

/** Shades-of-grey white balance (Minkowski norm p = 6) over the unsaturated pixels. */
export function grayWorld(img: ImageLike, p = 6): ImageLike {
  const { data } = img;
  const s = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (r > 250 || g > 250 || b > 250 || r + g + b < 30) continue;
    s[0] += (r / 255) ** p;
    s[1] += (g / 255) ** p;
    s[2] += (b / 255) ** p;
    n++;
  }
  if (!n) return img;
  const e = s.map((v) => (v / n) ** (1 / p));
  const m = (e[0] + e[1] + e[2]) / 3;
  const k = e.map((v) => (v > 1e-6 ? m / v : 1));
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    out[i] = data[i] * k[0];
    out[i + 1] = data[i + 1] * k[1];
    out[i + 2] = data[i + 2] * k[2];
    out[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}

/** Mat-colour test used to score fits (green-dominant chromaticity, on a flattened image). */
export type MatPixel = (r: number, g: number, b: number) => boolean;
export const greenPixel: MatPixel = (r, g, b) => g > r && g > b && g / (r + g + b + 1) > 0.4;

/**
 * Fit quality 0..1: share of mat-colour pixels inside the quad minus the share in a band around
 * it (a quad that leaks onto the floor, or misses part of the mat, scores lower).
 */
export function fitQuality(img: ImageLike, fit: MatFit, isMat: MatPixel = greenPixel): number {
  const Hi = fit.imageToMat;
  const { width: W, height: H, data } = img;
  const xs = fit.corners.map((p) => p.x), ys = fit.corners.map((p) => p.y);
  const pad = 0.15;
  const dw = fit.widthCm * pad, dd = fit.depthCm * pad;
  // bounding box of the padded quad
  const ring = [
    { x: -dw, y: -dd }, { x: fit.widthCm + dw, y: -dd }, { x: fit.widthCm + dw, y: fit.depthCm + dd }, { x: -dw, y: fit.depthCm + dd },
  ].map((p) => applyH(fit.matToImage, p));
  const x0 = Math.max(0, Math.floor(Math.min(...xs, ...ring.map((p) => p.x)))), x1 = Math.min(W - 1, Math.ceil(Math.max(...xs, ...ring.map((p) => p.x))));
  const y0 = Math.max(0, Math.floor(Math.min(...ys, ...ring.map((p) => p.y)))), y1 = Math.min(H - 1, Math.ceil(Math.max(...ys, ...ring.map((p) => p.y))));
  const step = Math.max(1, Math.round(Math.sqrt(((x1 - x0) * (y1 - y0)) / 40000)));
  let inN = 0, inM = 0, outN = 0, outM = 0;
  for (let y = y0; y <= y1; y += step)
    for (let x = x0; x <= x1; x += step) {
      const m = applyH(Hi, { x: x + 0.5, y: y + 0.5 });
      const inside = m.x >= 0 && m.y >= 0 && m.x <= fit.widthCm && m.y <= fit.depthCm;
      const near = m.x >= -dw && m.y >= -dd && m.x <= fit.widthCm + dw && m.y <= fit.depthCm + dd;
      if (!near) continue;
      const i = (y * W + x) * 4;
      const g = isMat(data[i], data[i + 1], data[i + 2]);
      if (inside) { inN++; if (g) inM++; }
      else { outN++; if (g) outM++; }
    }
  if (!inN) return 0;
  return Math.max(0, inM / inN - (outN ? outM / outN : 0));
}

export type RobustFit = { fit: MatFit | null; variant: 'raw' | 'flat' | 'flat+wb' | 'none'; quality: number; tried: { variant: string; quality: number }[] };

export type FitFn = (cv: CV, img: ImageLike, profile: MatProfile) => MatFit | null;

/** Above this quality the raw fit is kept without trying the other variants. */
export const GOOD_ENOUGH = 0.95;

/**
 * Fit the mat on the raw frame and, unless that is already clean, on the flattened and
 * white-balanced variants; keep the fit with the best quality (scored on the flattened image).
 * `prep` maps the frame before fitting (the custom-mat colour canonicaliser), `isMat` scores.
 */
export function fitMatRobust(cv: CV, img: ImageLike, profile: MatProfile, opts: { fit?: FitFn; prep?: (img: ImageLike) => ImageLike; isMat?: MatPixel; /** try only this variant */ only?: 'raw' | 'flat' | 'flat+wb' } = {}): RobustFit {
  const fit = opts.fit ?? fitMat;
  const prep = opts.prep ?? ((x: ImageLike) => x);
  const isMat = opts.isMat ?? greenPixel;
  const flat = flattenIllumination(img);
  const scoreImg = prep(flat);
  const tried: RobustFit['tried'] = [];
  let best: RobustFit = { fit: null, variant: 'none', quality: 0, tried };
  const attempt = (variant: RobustFit['variant'], src: () => ImageLike) => {
    const f = fit(cv, prep(src()), profile);
    const q = f ? fitQuality(scoreImg, f, isMat) : 0;
    tried.push({ variant, quality: q });
    if (f && q > best.quality) best = { fit: f, variant, quality: q, tried };
  };
  const want = (v: RobustFit['variant']) => !opts.only || opts.only === v;
  if (want('raw')) attempt('raw', () => img);
  if (want('flat') && best.quality < GOOD_ENOUGH) attempt('flat', () => flat);
  if (want('flat+wb') && best.quality < GOOD_ENOUGH) attempt('flat+wb', () => flattenIllumination(grayWorld(img)));
  return best;
}

