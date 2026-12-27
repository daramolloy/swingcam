// Mat colour thresholds in HSV (hue in degrees, saturation and value 0..1), editable in Settings
// and learnable from a tap on the mat. The defaults keep a green turf mat, including pale fibres
// under warm indoor light, and drop wood, grey or beige floors and the white parts of the mat.
import type { ImageLike } from './matFit.ts';

export type MatColor = {
  /** hue range in degrees; hueMin > hueMax wraps through 0 (red) */
  hueMin: number;
  hueMax: number;
  /** minimum saturation and value (brightness), 0..1 */
  satMin: number;
  valMin: number;
  /** smallest mat blob, % of the frame */
  minAreaPct: number;
};

export const DEFAULT_MAT_COLOR: MatColor = { hueMin: 70, hueMax: 170, satMin: 0.12, valMin: 0.12, minAreaPct: 0.5 };

export function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return { h, s: max ? d / max : 0, v: max / 255 };
}

const inHue = (h: number, c: MatColor) => (c.hueMin <= c.hueMax ? h >= c.hueMin && h <= c.hueMax : h >= c.hueMin || h <= c.hueMax);

/** 255 where the pixel has the mat colour. */
export function hsvMask(img: ImageLike, c: MatColor): Uint8Array {
  const { data } = img;
  const out = new Uint8Array(img.width * img.height);
  const vMin = c.valMin * 255;
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const max = r > g ? (r > b ? r : b) : g > b ? g : b;
    if (max < vMin) continue;
    const min = r < g ? (r < b ? r : b) : g < b ? g : b;
    const d = max - min;
    if (d === 0 || d / max < c.satMin) continue;
    if (inHue(rgbToHsv(r, g, b).h, c)) out[j] = 255;
  }
  return out;
}

const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
};

/**
 * Learn the mat colour from a tap at (x, y) (image px): the dominant hue of a small window,
 * a range wide enough for its spread (at least ±15°), and saturation / value floors well below
 * the darkest fibres there (shadows on the mat stay in).
 */
export function learnColor(img: ImageLike, x: number, y: number, radius = 12, base: MatColor = DEFAULT_MAT_COLOR): MatColor {
  const hs: number[] = [], ss: number[] = [], vs: number[] = [];
  const x0 = Math.max(0, Math.round(x - radius)), x1 = Math.min(img.width - 1, Math.round(x + radius));
  const y0 = Math.max(0, Math.round(y - radius)), y1 = Math.min(img.height - 1, Math.round(y + radius));
  for (let yy = y0; yy <= y1; yy++)
    for (let xx = x0; xx <= x1; xx++) {
      const i = (yy * img.width + xx) * 4;
      const p = rgbToHsv(img.data[i], img.data[i + 1], img.data[i + 2]);
      if (p.s < 0.04) continue; // grey / white fibres say nothing about the hue
      hs.push(p.h);
      ss.push(p.s);
      vs.push(p.v);
    }
  if (hs.length < 5) return base;
  // the dominant hue (10-degree histogram mode), so a shoe, the club or a line in the window
  // does not drag the range; then the circular mean of the pixels near it
  const bins = new Array(36).fill(0);
  for (const h of hs) bins[Math.floor(h / 10) % 36]++;
  let mode = 0;
  for (let k = 0; k < 36; k++) if (bins[k] + bins[(k + 35) % 36] + bins[(k + 1) % 36] > bins[mode] + bins[(mode + 35) % 36] + bins[(mode + 1) % 36]) mode = k;
  const centre = mode * 10 + 5;
  const near = (h: number) => Math.abs(((h - centre + 540) % 360) - 180) <= 40;
  let sx = 0, sy = 0;
  const keep: number[] = [];
  hs.forEach((h, i) => {
    if (!near(h)) return;
    keep.push(i);
    sx += Math.cos((h * Math.PI) / 180);
    sy += Math.sin((h * Math.PI) / 180);
  });
  const mean = ((Math.atan2(sy, sx) * 180) / Math.PI + 360) % 360;
  const dist = keep.map((i) => Math.abs(((hs[i] - mean + 540) % 360) - 180));
  const ssK = keep.map((i) => ss[i]), vsK = keep.map((i) => vs[i]);
  const half = Math.min(60, Math.max(15, quantile(dist, 0.9) + 10));
  const wrap = (h: number) => (Math.round(h) + 360) % 360;
  return {
    hueMin: wrap(mean - half),
    hueMax: wrap(mean + half),
    satMin: Math.max(0.05, +(quantile(ssK, 0.1) * 0.6).toFixed(2)),
    valMin: Math.max(0.05, +(quantile(vsK, 0.1) * 0.5).toFixed(2)),
    minAreaPct: base.minAreaPct,
  };
}
