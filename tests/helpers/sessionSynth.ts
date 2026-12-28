// Synthetic sessions for the regression harness: a recipe (golfer swing script, indoor scene,
// divot, clubhead sweep, pose noise and occlusions, settings) becomes the same SessionData a
// recorded device session decodes to, so both run through the same analyzeSession.
import type { AnalysisSettings, SessionData, SessionFrame } from '../../src/engine/analyze.ts';
import type { Landmark } from '../../src/pose/pose.ts';
import { learnMatColors } from '../../src/vision/customMat.ts';
import { renderScene, type Scene } from './floors.ts';
import { sweepFrame, type Sweep } from './streak.ts';
import { DEFAULT_SWING, drawFigure, figurePose as basePose, rng, type Divot, type FigurePose, type RGBA, type SwingScript } from './synth.ts';

export type Recipe = {
  /** stills (full resolution) and replay frames */
  width?: number;
  height?: number;
  frameWidth?: number;
  fps: number;
  swing?: Partial<SwingScript>;
  handedness?: 'right' | 'left';
  scene?: Partial<Pick<Scene, 'floor' | 'light' | 'placement' | 'shadow' | 'exposure' | 'noise' | 'matColor' | 'brush'>> & { mat?: boolean };
  divot?: Divot | null;
  /** clubhead sweep around impact (null: no streak, so the speed comes from the wrists) */
  sweep?: (Omit<Sweep, 'corners'> & { exposureS: number }) | null;
  pose?: { noise?: number; dropShare?: number; hideTrailWrist?: [number, number]; glitchShare?: number; seed?: number };
  /** learn a custom mat colour from a tap at the mat centre */
  customMatTap?: boolean;
  settings?: Partial<AnalysisSettings>;
};

const SWAP: Record<number, number> = { 11: 12, 12: 11, 13: 14, 14: 13, 15: 16, 16: 15, 23: 24, 24: 23, 25: 26, 26: 25, 27: 28, 28: 27 };

function mirrorImage(img: RGBA): RGBA {
  const { width: W, height: H, data } = img;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const a = (y * W + x) * 4, b = (y * W + (W - 1 - x)) * 4;
      out[a] = data[b]; out[a + 1] = data[b + 1]; out[a + 2] = data[b + 2]; out[a + 3] = 255;
    }
  return { width: W, height: H, data: out };
}

/** Area-average resize. */
export function resizeRGBA(img: RGBA, w: number, h: number): RGBA {
  const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  const sx = img.width / w, sy = img.height / h;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const acc = [0, 0, 0];
      let n = 0;
      for (let yy = Math.floor(y * sy); yy < Math.min(img.height, Math.ceil((y + 1) * sy)); yy++)
        for (let xx = Math.floor(x * sx); xx < Math.min(img.width, Math.ceil((x + 1) * sx)); xx++) {
          const i = (yy * img.width + xx) * 4;
          acc[0] += img.data[i]; acc[1] += img.data[i + 1]; acc[2] += img.data[i + 2]; n++;
        }
      const o = (y * w + x) * 4;
      out.data[o] = acc[0] / n; out.data[o + 1] = acc[1] / n; out.data[o + 2] = acc[2] / n; out.data[o + 3] = 255;
    }
  return out;
}

const mirrorLm = (lm: Landmark[]) => lm.map((_, i) => ({ ...lm[SWAP[i] ?? i], x: 1 - lm[SWAP[i] ?? i].x }));

export const DEFAULT_SETTINGS: AnalysisSettings = { handedness: 'right', heightCm: 175, club: '7i', ballLineCm: 30, matWidthCm: 60, matDepthCm: 30, matMode: 'mat', calibration: 1, exposureS: null };

/** The figure moved down or up by dy px (feet just behind the mat for any camera placement). */
function shifted(fp: FigurePose, dy: number, H: number): FigurePose {
  return {
    landmarks: fp.landmarks.map((l) => ({ ...l, y: l.y + dy / H })),
    clubHead: { x: fp.clubHead.x, y: fp.clubHead.y + dy },
    hands: { x: fp.hands.x, y: fp.hands.y + dy },
  };
}

export function synthesize(r: Recipe): SessionData {
  const W = r.width ?? 640, H = r.height ?? 360;
  const fw = r.frameWidth ?? 384, fh = Math.round((fw * H) / W);
  const s: SwingScript = { ...DEFAULT_SWING, ...r.swing, fps: r.fps };
  const left = r.handedness === 'left';
  const sc = r.scene ?? {};
  const scene = (w: number, h: number, seed: number, divot?: Divot): Scene => ({
    width: w, height: h, floor: sc.floor ?? 'plain', light: sc.light ?? 'neutral', placement: sc.placement ?? 'default',
    shadow: sc.shadow, exposure: sc.exposure, noise: sc.noise ?? 3, matColor: sc.matColor, brush: sc.brush, mat: sc.mat, seed, divot,
  });
  const flip = (img: RGBA) => (left ? mirrorImage(img) : img);
  // stand the golfer just behind the mat's far edge (the shoes 2 % of the frame above it)
  const far = Math.min(...renderScene({ width: 8, height: 8, floor: 'plain', light: 'neutral', placement: sc.placement ?? 'default', mat: false }).corners.map((p) => p.y)) / 8;
  const dyN = far - 0.02 - 0.78;
  const figurePose = (sw: SwingScript, t: number, w: number, h: number) => shifted(basePose(sw, t, w, h), dyN * h, h);
  // the divot is drawn right-handed; mirrored with the image for a left-hander
  const beforeT = s.tTakeaway + 0.25, afterT = s.tImpact + 0.5;
  const b = renderScene(scene(W, H, 11));
  drawFigure(b.img, figurePose(s, beforeT, W, H));
  const a = renderScene(scene(W, H, 12, r.divot ?? undefined));
  drawFigure(a.img, figurePose(s, afterT, W, H));

  const rand = rng(r.pose?.seed ?? 21);
  // replay frames come from the same camera as the stills: the same floor and mat, downscaled
  const bg = resizeRGBA(renderScene(scene(W, H, 11)).img, fw, fh);
  const frameCorners = renderScene({ ...scene(8, 8, 1), width: fw, height: fh, mat: false }).corners;
  const frames: SessionFrame[] = [];
  for (let i = 0; i <= Math.round(s.tEnd * s.fps); i++) {
    const t = i / s.fps;
    let lm: Landmark[] | null = figurePose(s, t, W, H).landmarks.map((p) => ({ ...p }));
    const p = r.pose ?? {};
    if (p.noise) lm = lm.map((q) => ({ ...q, x: q.x + (rand() - 0.5) * p.noise!, y: q.y + (rand() - 0.5) * p.noise! }));
    if (p.hideTrailWrist && t >= p.hideTrailWrist[0] && t <= p.hideTrailWrist[1]) lm[16] = { ...lm[16], x: 0, y: 0, visibility: 0.05 };
    if (p.glitchShare && rand() < p.glitchShare) lm[15] = { ...lm[15], x: rand(), y: rand() * 0.3 };
    if (p.dropShare && rand() < p.dropShare) lm = null;
    if (lm && left) lm = mirrorLm(lm);
    const f: SessionFrame = { t, landmarks: lm };
    if (Math.abs(t - s.tImpact) < 0.15) {
      // the golfer's body at this moment, without hands and club: the synthetic golfer is small next
      // to the mat, so its hands would reach into the band; the club is the sweep
      const scene = { width: fw, height: fh, data: new Uint8ClampedArray(bg.data) };
      const fp = figurePose(s, t, fw, fh);
      drawFigure(scene, { ...fp, clubHead: { x: -99, y: -99 }, hands: { x: -99, y: -99 } });
      f.image = flip(r.sweep ? sweepFrame(scene, { ...r.sweep, corners: frameCorners }, t - s.tImpact, r.sweep.exposureS, 24, sc.noise ?? 3, 7 + i) : scene);
    }
    frames.push(f);
  }
  const before = flip(b.img);
  let customMat = null;
  if (r.customMatTap) {
    const c = b.corners.reduce((acc, q) => ({ x: acc.x + q.x / 4, y: acc.y + q.y / 4 }), { x: 0, y: 0 });
    customMat = learnMatColors(before, left ? W - 1 - c.x : c.x, c.y);
  }
  return {
    settings: { ...DEFAULT_SETTINGS, handedness: r.handedness ?? 'right', ...r.settings },
    aspect: W / H,
    customMat,
    manualCorners: null,
    stills: { before: { t: beforeT, image: before }, after: { t: afterT, image: flip(a.img) } },
    frames,
  };
}

/** True mat corners of a recipe's stills (for checks in the generator). */
export function recipeCorners(r: Recipe) {
  const W = r.width ?? 640, H = r.height ?? 360;
  const c = renderScene({ width: W, height: H, floor: 'plain', light: 'neutral', placement: r.scene?.placement ?? 'default', mat: false }).corners;
  return r.handedness === 'left' ? c.map((p) => ({ x: W - p.x, y: p.y })) : c;
}
