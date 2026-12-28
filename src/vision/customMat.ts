// Custom mat: learn the mat's fibre colour from one tap, then map every frame to the default
// mat's look (mat colour -> the default green, everything else -> grey at its own brightness).
// The default mat fit, the robust fit and the divot diff then work unchanged for any colour:
// a brushed divot (fibres turned to their white side) is "was mat colour, is now not".
//
// Colour model: chromaticity (r, g) = (R, G) / (R + G + B), which ignores brightness, as a
// Gaussian: median of a window around the tap, covariance of the pixels near the median.
import type { ImageLike } from './matFit.ts';

export type CustomMat = {
  kind: 'custom';
  /** mean chromaticity */
  r: number;
  g: number;
  /** inverse covariance (2 x 2, symmetric): a, b, c for [[a, b], [b, c]] */
  ia: number;
  ib: number;
  ic: number;
  /** Mahalanobis distance accepted as mat colour */
  maxDist: number;
  /** minimum R + G + B for a pixel to be judged (dark pixels have no reliable colour) */
  minSum: number;
  /** pixels used and how spread they were (for the UI: a tap on a textured floor is unsure) */
  samples: number;
  spread: number;
};

/** The default mat's fibre and white colours, what canonicalise() maps to. */
export const CANON_GREEN: [number, number, number] = [46, 128, 58];

const SIGMA_FLOOR = 0.012;

/**
 * Learn the mat colour around a tap at (x, y), image px. Returns null if the window has too few
 * usable pixels (deep shadow, off the image). `spread` above about 0.03 means a mixed window.
 */
export function learnMatColors(img: ImageLike, x: number, y: number, radius = 10): CustomMat | null {
  const rs: number[] = [], gs: number[] = [];
  const { width: W, height: H, data } = img;
  for (let yy = Math.max(0, Math.round(y - radius)); yy <= Math.min(H - 1, Math.round(y + radius)); yy++)
    for (let xx = Math.max(0, Math.round(x - radius)); xx <= Math.min(W - 1, Math.round(x + radius)); xx++) {
      if ((xx - x) ** 2 + (yy - y) ** 2 > radius * radius) continue;
      const i = (yy * W + xx) * 4;
      const s = data[i] + data[i + 1] + data[i + 2];
      if (s < 45) continue;
      rs.push(data[i] / s);
      gs.push(data[i + 1] / s);
    }
  if (rs.length < 12) return null;
  const med = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];
  const mr = med(rs), mg = med(gs);
  // keep the 75 % of pixels nearest the median (drops white brush marks and specks in the window)
  const d = rs.map((r, i) => Math.hypot(r - mr, gs[i] - mg));
  const cut = [...d].sort((a, b) => a - b)[Math.floor(0.75 * (d.length - 1))];
  let n = 0, sr = 0, sg = 0;
  for (let i = 0; i < d.length; i++) if (d[i] <= cut) { sr += rs[i]; sg += gs[i]; n++; }
  const r = sr / n, g = sg / n;
  let srr = 0, sgg = 0, srg = 0;
  for (let i = 0; i < d.length; i++) {
    if (d[i] > cut) continue;
    srr += (rs[i] - r) ** 2;
    sgg += (gs[i] - g) ** 2;
    srg += (rs[i] - r) * (gs[i] - g);
  }
  // trimmed samples underestimate the spread: widen, and floor it (sensor noise, light changes)
  const vr = Math.max(SIGMA_FLOOR ** 2, (srr / n) * 1.6), vg = Math.max(SIGMA_FLOOR ** 2, (sgg / n) * 1.6);
  const cov = (srg / n) * 1.6;
  const det = vr * vg - cov * cov;
  return { kind: 'custom', r, g, ia: vg / det, ib: -cov / det, ic: vr / det, maxDist: 3.5, minSum: 45, samples: rs.length, spread: Math.sqrt((srr + sgg) / n) };
}

/** Mahalanobis distance of a pixel's chromaticity from the mat colour (Infinity if too dark). */
export function matColorDistance(m: CustomMat, R: number, G: number, B: number): number {
  const s = R + G + B;
  if (s < m.minSum) return Infinity;
  const dr = R / s - m.r, dg = G / s - m.g;
  return Math.sqrt(m.ia * dr * dr + 2 * m.ib * dr * dg + m.ic * dg * dg);
}

/** The frame as if it showed the default green mat: mat colour -> green, the rest -> grey. */
export function canonicalize(img: ImageLike, m: CustomMat): ImageLike {
  const { data } = img;
  const out = new Uint8ClampedArray(data.length);
  const [cr, cg, cb] = CANON_GREEN;
  const cl = 0.299 * cr + 0.587 * cg + 0.114 * cb;
  for (let i = 0; i < data.length; i += 4) {
    const R = data[i], G = data[i + 1], B = data[i + 2];
    const L = 0.299 * R + 0.587 * G + 0.114 * B;
    if (matColorDistance(m, R, G, B) <= m.maxDist) {
      const k = L / cl;
      out[i] = cr * k;
      out[i + 1] = cg * k;
      out[i + 2] = cb * k;
    } else out[i] = out[i + 1] = out[i + 2] = L;
    out[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}
