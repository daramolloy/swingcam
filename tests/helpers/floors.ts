// Synthetic indoor scenes for mat-fit robustness: floor materials (wood, carpet, tiles, concrete),
// light colour (warm tungsten, cool daylight LED), soft and hard shadows across the mat, sensor
// noise, and camera placements from low (thin, strongly foreshortened mat) to high.
import { applyH, homographyFrom4, invertH, matRectCm, type Pt } from '../../src/core/homography.ts';
import { drawMat, fillCircle, fillPoly, inDivot, makeImage, rng, type Divot, type RGB, type RGBA } from './synth.ts';

export type Floor = 'plain' | 'wood' | 'carpet' | 'tiles' | 'concrete' | 'greenCarpet';
export type Light = 'neutral' | 'warm' | 'cool' | 'tungsten';
export type Placement = 'default' | 'low' | 'high' | 'tilted';

export type Scene = {
  width: number;
  height: number;
  floor: Floor;
  light: Light;
  placement: Placement;
  /** a soft shadow band (golfer's body) and a hard-edged shadow (furniture) over the mat */
  shadow?: 'none' | 'soft' | 'hard' | 'deep';
  /** overall brightness, 1 = normal */
  exposure?: number;
  /** extra per-pixel Gaussian-ish noise (std, 0-255 units) */
  noise?: number;
  divot?: Divot;
  seed?: number;
  /** mat colours (default: the green-and-white brush mat) */
  matColor?: RGB;
  matWhite?: RGB;
  /** brushed share of the divot pixels and how far they turned white (0..1); default 0.85, 1 */
  brush?: { fraction: number; strength: number };
  /** camera shake: the whole mat shifted by this many px */
  shift?: Pt;
  /** small white specks (lint, tee bits, ball marks) scattered on the mat */
  specks?: number;
  /** false = bare floor, no mat */
  mat?: boolean;
};

export const LIGHT_GAIN: Record<Light, RGB> = { neutral: [1, 1, 1], warm: [1.25, 1.0, 0.68], cool: [0.85, 1.0, 1.22], tungsten: [1.5, 1.0, 0.45] };

/** Image corners TL TR BR BL for a camera placement. */
export function placementCorners(W: number, H: number, p: Placement): Pt[] {
  const cx = W / 2;
  switch (p) {
    case 'low': // camera near the floor: the 30 cm depth is squashed into a thin band
      return [{ x: cx - W * 0.24, y: H * 0.86 }, { x: cx + W * 0.24, y: H * 0.86 }, { x: cx + W * 0.29, y: H * 0.93 }, { x: cx - W * 0.29, y: H * 0.93 }];
    case 'high': // tripod above head height: nearly a rectangle, deeper
      return [{ x: cx - W * 0.2, y: H * 0.7 }, { x: cx + W * 0.2, y: H * 0.7 }, { x: cx + W * 0.215, y: H * 0.94 }, { x: cx - W * 0.215, y: H * 0.94 }];
    case 'tilted': // off to one side and rolled
      return [{ x: W * 0.22, y: H * 0.78 }, { x: W * 0.64, y: H * 0.74 }, { x: W * 0.7, y: H * 0.9 }, { x: W * 0.24, y: H * 0.95 }];
    default:
      return [{ x: cx - W * 0.22, y: H * 0.8 }, { x: cx + W * 0.22, y: H * 0.8 }, { x: cx + W * 0.25, y: H * 0.955 }, { x: cx - W * 0.25, y: H * 0.955 }];
  }
}

const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

function floorColor(f: Floor, x: number, y: number, rand: () => number): RGB {
  const n = (rand() - 0.5) * 14;
  switch (f) {
    case 'wood': {
      // planks along x, grain stripes, board-to-board tone changes, dark seams
      const plank = Math.floor(y / 38);
      const tone = ((plank * 2654435761) % 97) / 97 - 0.5;
      const grain = Math.sin(x * 0.07 + Math.sin(y * 0.21 + plank) * 3) * 10;
      if (y % 38 < 2) return [70 + n, 45 + n, 28 + n];
      return [165 + tone * 40 + grain + n, 112 + tone * 30 + grain * 0.7 + n, 68 + tone * 20 + grain * 0.4 + n];
    }
    case 'carpet': {
      const k = (rand() - 0.5) * 40; // strong texture
      return [118 + k, 112 + k, 108 + k];
    }
    case 'greenCarpet': {
      // a dull olive-grey carpet: slightly green, far less saturated than the mat
      const k = (rand() - 0.5) * 30;
      return [100 + k, 112 + k, 96 + k];
    }
    case 'tiles': {
      const g = x % 64 < 3 || y % 64 < 3;
      if (g) return [90 + n, 90 + n, 88 + n];
      const t = (((Math.floor(x / 64) * 31 + Math.floor(y / 64) * 17) % 7) - 3) * 4;
      return [214 + t + n, 210 + t + n, 200 + t + n];
    }
    case 'concrete':
      return [128 + n * 1.5, 126 + n * 1.5, 122 + n * 1.5];
    default:
      return [150 + n, 132 + n, 110 + n];
  }
}

/** Render the scene; returns the image and the true mat corners. */
export function renderScene(s: Scene): { img: RGBA; corners: Pt[] } {
  const { width: W, height: H } = s;
  const img = makeImage(W, H);
  const rand = rng(s.seed ?? 7);
  const sh = s.shift ?? { x: 0, y: 0 };
  const corners = placementCorners(W, H, s.placement).map((p) => ({ x: p.x + sh.x, y: p.y + sh.y }));
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const c = floorColor(s.floor, x, y, rand);
      const i = (y * W + x) * 4;
      img.data[i] = clamp(c[0]);
      img.data[i + 1] = clamp(c[1]);
      img.data[i + 2] = clamp(c[2]);
      img.data[i + 3] = 255;
    }
  if (s.mat === false) {
    /* bare floor */
  } else if (s.matColor) {
    // a custom mat: flat colour fibres, white where brushed
    const Hi = invertH(homographyFrom4(matRectCm(60, 30), corners));
    const mc = s.matColor, wc = s.matWhite ?? [226, 232, 224];
    const br = s.brush ?? { fraction: 0.85, strength: 1 };
    const mix: RGB = [mc[0] + (wc[0] - mc[0]) * br.strength, mc[1] + (wc[1] - mc[1]) * br.strength, mc[2] + (wc[2] - mc[2]) * br.strength];
    fillPoly(img, corners, (x, y) => {
      const m = applyH(Hi, { x: x + 0.5, y: y + 0.5 });
      const n = (rand() - 0.5) * 18;
      const c = s.divot && inDivot(s.divot, m.x, m.y) && rand() < br.fraction ? mix : mc;
      return [clamp(c[0] + n), clamp(c[1] + n), clamp(c[2] + n)];
    });
  } else drawMat(img, { width: W, height: H, corners, matCm: { w: 60, d: 30 }, divot: s.divot, seed: s.seed }, rand);
  if (s.specks && s.mat !== false) {
    const Hm = homographyFrom4(matRectCm(60, 30), corners);
    const sr = rng((s.seed ?? 7) * 31 + 1);
    for (let k = 0; k < s.specks; k++) fillCircle(img, applyH(Hm, { x: 2 + sr() * 56, y: 2 + sr() * 26 }), 1 + sr() * 1.5, [235, 235, 230]);
  }
  applyLight(img, s, corners, rand);
  return { img, corners };
}

/** Light colour, exposure, shadows and sensor noise over the whole frame (in place). */
export function applyLight(img: RGBA, s: Pick<Scene, 'light' | 'shadow' | 'exposure' | 'noise'>, corners: Pt[], rand: () => number) {
  const W = img.width, H = img.height;
  const g = LIGHT_GAIN[s.light];
  const e = s.exposure ?? 1;
  const midX = (corners[0].x + corners[1].x) / 2;
  const matW = corners[1].x - corners[0].x;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let k = e;
      if (s.shadow === 'soft') {
        // the golfer's soft body shadow: a blurred band across the mat, down to 45 %
        const d = (x - (midX - 0.1 * matW)) / (0.12 * matW);
        k *= 1 - 0.55 * Math.exp(-d * d);
      } else if (s.shadow === 'hard') {
        // a hard-edged shadow over the right third of the frame, down to 35 %
        if (x + 0.3 * (y - H * 0.7) > midX + 0.18 * matW) k *= 0.35;
      } else if (s.shadow === 'deep') {
        // a deep hard shadow over the left half of the mat, down to 22 %
        if (x - 0.2 * (y - H * 0.7) < midX - 0.05 * matW) k *= 0.22;
      }
      const i = (y * W + x) * 4;
      const nz = s.noise ? (rand() + rand() + rand() - 1.5) * 2 * s.noise : 0;
      img.data[i] = clamp(img.data[i] * g[0] * k + nz);
      img.data[i + 1] = clamp(img.data[i + 1] * g[1] * k + nz);
      img.data[i + 2] = clamp(img.data[i + 2] * g[2] * k + nz);
    }
}

export const FLOORS: Floor[] = ['plain', 'wood', 'carpet', 'tiles', 'concrete', 'greenCarpet'];
export const LIGHTS: Light[] = ['neutral', 'warm', 'cool', 'tungsten'];
export const PLACEMENTS: Placement[] = ['default', 'low', 'high', 'tilted'];
