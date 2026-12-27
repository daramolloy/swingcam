// Synthetic test data: a tiny software rasterizer, mat scenes (green-and-white
// divot mat on a floor, seen in perspective) and a rendered golfer swinging a club.
// Used by the unit tests and by scripts/make-fake-camera.ts (the headless fake camera).
// No real clip is used anywhere.
import { applyH, homographyFrom4, invertH, matRectCm, type H3, type Pt } from '../../src/core/homography.ts';

export type RGBA = { width: number; height: number; data: Uint8ClampedArray };
export type RGB = [number, number, number];

export function makeImage(width: number, height: number, fill: RGB = [0, 0, 0]): RGBA {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function put(img: RGBA, x: number, y: number, c: RGB) {
  const i = (y * img.width + x) * 4;
  img.data[i] = c[0];
  img.data[i + 1] = c[1];
  img.data[i + 2] = c[2];
}

/** Fill a convex polygon (pixel centres inside). */
export function fillPoly(img: RGBA, poly: Pt[], color: RGB | ((x: number, y: number) => RGB | null)) {
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  const x0 = Math.max(0, Math.floor(Math.min(...xs)));
  const x1 = Math.min(img.width - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(img.height - 1, Math.ceil(Math.max(...ys)));
  const n = poly.length;
  // orientation-independent inside test
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  const sgn = area >= 0 ? 1 : -1;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      let inside = true;
      for (let i = 0; i < n && inside; i++) {
        const a = poly[i], b = poly[(i + 1) % n];
        if (sgn * ((b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x)) < 0) inside = false;
      }
      if (!inside) continue;
      const c = typeof color === 'function' ? color(x, y) : color;
      if (c) put(img, x, y, c);
    }
  }
}

export function fillCircle(img: RGBA, c: Pt, rx: number, color: RGB, ry = rx) {
  for (let y = Math.max(0, Math.floor(c.y - ry)); y <= Math.min(img.height - 1, Math.ceil(c.y + ry)); y++)
    for (let x = Math.max(0, Math.floor(c.x - rx)); x <= Math.min(img.width - 1, Math.ceil(c.x + rx)); x++) {
      const dx = (x + 0.5 - c.x) / rx, dy = (y + 0.5 - c.y) / ry;
      if (dx * dx + dy * dy <= 1) put(img, x, y, color);
    }
}

/** Thick line with round caps. */
export function line(img: RGBA, a: Pt, b: Pt, width: number, color: RGB) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L = Math.hypot(dx, dy) || 1;
  const nx = (-dy / L) * (width / 2), ny = (dx / L) * (width / 2);
  fillPoly(img, [
    { x: a.x + nx, y: a.y + ny },
    { x: b.x + nx, y: b.y + ny },
    { x: b.x - nx, y: b.y - ny },
    { x: a.x - nx, y: a.y - ny },
  ], color);
  fillCircle(img, a, width / 2, color);
  fillCircle(img, b, width / 2, color);
}

// ---------------------------------------------------------------- mat scenes

/** Rotated rectangle in mat cm; skewDeg tilts the two end edges (entry/exit) by that angle (parallelogram). */
export type Divot = { cx: number; cy: number; length: number; width: number; angleDeg: number; skewDeg?: number };

export type MatScene = {
  width: number;
  height: number;
  /** Image corners TL, TR, BR, BL (TL = far-left mat corner). */
  corners: Pt[];
  matCm: { w: number; d: number };
  divot?: Divot;
  seed?: number;
  /** Multiply all colours (lighting); 1 = normal. */
  light?: number;
};

const FLOOR: RGB = [150, 132, 110];
const GREEN: RGB = [46, 128, 58];
const WHITE: RGB = [226, 232, 224];

/** Is mat point (u, v) cm inside the divot's rotated rectangle? */
export function inDivot(d: Divot, u: number, v: number): boolean {
  const a = (d.angleDeg * Math.PI) / 180;
  const du = u - d.cx, dv = v - d.cy;
  const along = du * Math.cos(a) + dv * Math.sin(a);
  const across = -du * Math.sin(a) + dv * Math.cos(a);
  const sheared = along + across * Math.tan(((d.skewDeg ?? 0) * Math.PI) / 180);
  return Math.abs(sheared) <= d.length / 2 && Math.abs(across) <= d.width / 2;
}

/** Draw the floor and the mat (green brushed fibres; white where the divot brushed them). */
export function drawMat(img: RGBA, s: MatScene, rand = rng(s.seed ?? 1)) {
  const light = s.light ?? 1;
  const Hm2i = homographyFrom4(matRectCm(s.matCm.w, s.matCm.d), s.corners);
  const Hi2m: H3 = invertH(Hm2i);
  const shade = (c: RGB, n: number): RGB => [
    Math.min(255, c[0] * light + n), Math.min(255, c[1] * light + n), Math.min(255, c[2] * light + n),
  ];
  fillPoly(img, s.corners, (x, y) => {
    const m = applyH(Hi2m, { x: x + 0.5, y: y + 0.5 });
    const n = (rand() - 0.5) * 18;
    if (s.divot && inDivot(s.divot, m.x, m.y)) {
      // brushed fibres show their white side, with a little green left in
      return rand() < 0.85 ? shade(WHITE, n) : shade(GREEN, n);
    }
    return shade(GREEN, n);
  });
}

export function drawFloor(img: RGBA, rand: () => number, light = 1) {
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      const n = (rand() - 0.5) * 20 + Math.sin(x * 0.05) * 4;
      put(img, x, y, [FLOOR[0] * light + n, FLOOR[1] * light + n, FLOOR[2] * light + n].map((v) => Math.max(0, Math.min(255, v))) as RGB);
    }
}

export function renderMatScene(s: MatScene): RGBA {
  const img = makeImage(s.width, s.height);
  const rand = rng(s.seed ?? 1);
  drawFloor(img, rand, s.light ?? 1);
  drawMat(img, s, rand);
  return img;
}

/** A plausible face-on mat placement: across the bottom of the frame, mild perspective, slight roll. */
export function defaultMatCorners(width: number, height: number, rollDeg = 0, shiftX = 0): Pt[] {
  const cx = width / 2 + shiftX;
  const far = height * 0.8, near = height * 0.955;
  const halfFar = width * 0.22, halfNear = width * 0.25;
  const pts = [
    { x: cx - halfFar, y: far },
    { x: cx + halfFar, y: far },
    { x: cx + halfNear, y: near },
    { x: cx - halfNear, y: near },
  ];
  const a = (rollDeg * Math.PI) / 180;
  const c = { x: cx, y: (far + near) / 2 };
  return pts.map((p) => ({
    x: c.x + (p.x - c.x) * Math.cos(a) - (p.y - c.y) * Math.sin(a),
    y: c.y + (p.x - c.x) * Math.sin(a) + (p.y - c.y) * Math.cos(a),
  }));
}

// ---------------------------------------------------------------- golfer

/** MediaPipe pose landmark indices used by the app. */
export const LM = { nose: 0, lShoulder: 11, rShoulder: 12, lElbow: 13, rElbow: 14, lWrist: 15, rWrist: 16, lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnkle: 27, rAnkle: 28 } as const;

export type SwingScript = {
  fps: number;
  /** seconds: idle (hands up), address start, takeaway, top, impact, finish, end */
  tIdleEnd: number;
  tTakeaway: number;
  tTop: number;
  tImpact: number;
  tFinish: number;
  tEnd: number;
};

export const DEFAULT_SWING: SwingScript = { fps: 30, tIdleEnd: 0.6, tTakeaway: 2.2, tTop: 3.1, tImpact: 3.4, tFinish: 3.9, tEnd: 6.0 };

/** Arm angle theta (rad) about the shoulder centre: 0 = hands straight down (address/impact),
 *  negative = towards image left (trail side for a right-hander facing the camera). */
export function armAngle(s: SwingScript, t: number): number {
  const top = (-150 * Math.PI) / 180, fin = (150 * Math.PI) / 180;
  if (t < s.tTakeaway) return 0;
  if (t < s.tTop) {
    const u = (t - s.tTakeaway) / (s.tTop - s.tTakeaway);
    return top * (0.5 - 0.5 * Math.cos(Math.PI * u));
  }
  if (t < s.tImpact) {
    const u = (t - s.tTop) / (s.tImpact - s.tTop);
    return top * (1 - u * u); // accelerating into impact
  }
  if (t < s.tFinish) {
    const u = (t - s.tImpact) / (s.tFinish - s.tImpact);
    const w = 2 * (s.tImpact - s.tTop) > 0 ? 1 : 1;
    return fin * w * Math.sin((Math.PI / 2) * u);
  }
  return fin;
}

export type FigurePose = {
  /** 33 landmarks, normalized [0,1] image coordinates (unmirrored). */
  landmarks: { x: number; y: number; z: number; visibility: number }[];
  clubHead: Pt;
  hands: Pt;
};

/** Golfer geometry (pixels) for a frame size; a right-hander facing the camera, ball at mat centre. */
export function figurePose(s: SwingScript, t: number, W: number, H: number, idleHandsUp = true): FigurePose {
  const cx = W / 2;
  const headY = H * 0.17, shY = H * 0.3, hipY = H * 0.52, kneeY = H * 0.66, ankY = H * 0.78;
  const shHalf = W * 0.055, hipHalf = W * 0.04;
  const S = { x: cx, y: shY + H * 0.02 };
  const R = H * 0.26; // shoulder centre to hands
  const clubLen = H * 0.33;
  let th = armAngle(s, t);
  let hands: Pt;
  let clubAng: number;
  if (idleHandsUp && t < s.tIdleEnd) {
    // idle: hands held at the chest, club pointing up
    hands = { x: cx + W * 0.02, y: H * 0.36 };
    clubAng = Math.PI;
    th = 0;
  } else {
    hands = { x: S.x + R * Math.sin(th), y: S.y + R * Math.cos(th) * 0.95 };
    clubAng = th * 1.15;
  }
  const clubHead = { x: hands.x + clubLen * Math.sin(clubAng), y: hands.y + clubLen * Math.cos(clubAng) };
  const sway = 0;
  const pts: Record<number, Pt> = {
    [LM.nose]: { x: cx + sway, y: headY },
    [LM.rShoulder]: { x: cx - shHalf, y: shY },
    [LM.lShoulder]: { x: cx + shHalf, y: shY },
    [LM.rHip]: { x: cx - hipHalf, y: hipY },
    [LM.lHip]: { x: cx + hipHalf, y: hipY },
    [LM.rKnee]: { x: cx - hipHalf * 1.3, y: kneeY },
    [LM.lKnee]: { x: cx + hipHalf * 1.3, y: kneeY },
    [LM.rAnkle]: { x: cx - hipHalf * 1.6, y: ankY },
    [LM.lAnkle]: { x: cx + hipHalf * 1.6, y: ankY },
    [LM.lWrist]: { x: hands.x + 3, y: hands.y },
    [LM.rWrist]: { x: hands.x - 3, y: hands.y + 4 },
  };
  pts[LM.lElbow] = { x: (pts[LM.lShoulder].x + hands.x) / 2 + 4, y: (pts[LM.lShoulder].y + hands.y) / 2 };
  pts[LM.rElbow] = { x: (pts[LM.rShoulder].x + hands.x) / 2 - 4, y: (pts[LM.rShoulder].y + hands.y) / 2 };
  const landmarks = Array.from({ length: 33 }, (_, i) => {
    const p = pts[i] ?? pts[LM.nose];
    return { x: p.x / W, y: p.y / H, z: 0, visibility: pts[i] ? 0.99 : 0.5 };
  });
  return { landmarks, clubHead, hands };
}

const SKIN: RGB = [224, 172, 140];
const SHIRT: RGB = [40, 90, 170];
const PANTS: RGB = [50, 50, 60];
const HAIR: RGB = [60, 40, 25];

/** Draw the golfer with filled body shapes (head with a face, torso, limbs) and the club. */
export function drawFigure(img: RGBA, f: FigurePose) {
  const W = img.width, H = img.height;
  const P = (i: number) => ({ x: f.landmarks[i].x * W, y: f.landmarks[i].y * H });
  const lw = Math.max(3, W * 0.022);
  // legs
  line(img, P(LM.lHip), P(LM.lKnee), lw * 1.4, PANTS);
  line(img, P(LM.lKnee), P(LM.lAnkle), lw * 1.2, PANTS);
  line(img, P(LM.rHip), P(LM.rKnee), lw * 1.4, PANTS);
  line(img, P(LM.rKnee), P(LM.rAnkle), lw * 1.2, PANTS);
  fillCircle(img, { x: P(LM.lAnkle).x + 4, y: P(LM.lAnkle).y + 3 }, lw * 0.9, [30, 30, 30], lw * 0.5);
  fillCircle(img, { x: P(LM.rAnkle).x - 4, y: P(LM.rAnkle).y + 3 }, lw * 0.9, [30, 30, 30], lw * 0.5);
  // torso
  fillPoly(img, [P(LM.rShoulder), P(LM.lShoulder), P(LM.lHip), P(LM.rHip)], SHIRT);
  line(img, P(LM.rShoulder), P(LM.lShoulder), lw, SHIRT);
  // neck + head with a simple face
  const nose = P(LM.nose);
  const shC = { x: (P(LM.lShoulder).x + P(LM.rShoulder).x) / 2, y: P(LM.lShoulder).y };
  line(img, { x: shC.x, y: shC.y }, { x: nose.x, y: nose.y + H * 0.03 }, lw, SKIN);
  const hr = H * 0.055;
  fillCircle(img, { x: nose.x, y: nose.y - hr * 0.35 }, hr * 0.95, HAIR, hr * 0.8);
  fillCircle(img, { x: nose.x, y: nose.y }, hr * 0.8, SKIN, hr);
  fillCircle(img, { x: nose.x - hr * 0.33, y: nose.y - hr * 0.2 }, hr * 0.12, [30, 30, 30]);
  fillCircle(img, { x: nose.x + hr * 0.33, y: nose.y - hr * 0.2 }, hr * 0.12, [30, 30, 30]);
  line(img, { x: nose.x - hr * 0.25, y: nose.y + hr * 0.45 }, { x: nose.x + hr * 0.25, y: nose.y + hr * 0.45 }, 2, [150, 60, 60]);
  // arms
  line(img, P(LM.lShoulder), P(LM.lElbow), lw, SHIRT);
  line(img, P(LM.rShoulder), P(LM.rElbow), lw, SHIRT);
  line(img, P(LM.lElbow), P(LM.lWrist), lw * 0.8, SKIN);
  line(img, P(LM.rElbow), P(LM.rWrist), lw * 0.8, SKIN);
  // club: grey shaft, dark head
  line(img, f.hands, f.clubHead, 2.5, [190, 190, 196]);
  fillCircle(img, f.clubHead, lw * 0.9, [20, 20, 24], lw * 0.55);
  fillCircle(img, f.hands, lw * 0.6, [20, 20, 20]);
}

/** 16-bit frame index barcode in the top-left corner: 16 blocks of `b` px, white = 1. */
export function drawBarcode(img: RGBA, index: number, b = 8) {
  for (let bit = 0; bit < 16; bit++) {
    const on = (index >> bit) & 1;
    const c: RGB = on ? [255, 255, 255] : [0, 0, 0];
    for (let y = 0; y < b; y++) for (let x = 0; x < b; x++) put(img, bit * b + x, y, c);
  }
}

/** The ground-truth divot of the fake camera clip, in mat cm (60 x 30 mat, ball line at u = 30). */
export const FAKE_DIVOT: Divot = { cx: 34, cy: 15, length: 12, width: 4, angleDeg: 4 };

export type FakeFrame = { img: RGBA; pose: FigurePose; t: number; afterImpact: boolean };

/** Render frame `i` of the fake camera clip. */
export function renderFakeFrame(i: number, W: number, H: number, s: SwingScript = DEFAULT_SWING): FakeFrame {
  const t = i / s.fps;
  const img = makeImage(W, H);
  const rand = rng(1000 + i);
  drawFloor(img, rand);
  const afterImpact = t >= s.tImpact + 0.5 / s.fps;
  drawMat(img, { width: W, height: H, corners: defaultMatCorners(W, H), matCm: { w: 60, d: 30 }, divot: afterImpact ? FAKE_DIVOT : undefined }, rand);
  const pose = figurePose(s, t, W, H);
  drawFigure(img, pose);
  drawBarcode(img, i);
  return { img, pose, t, afterImpact };
}
