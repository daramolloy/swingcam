// Clubhead speed from the motion streak, with the mat scale.
//
// Around impact the clubhead moves tens of centimetres while the shutter is open, so instead of a
// head the frame shows a dark streak along the target line. The darkening of each image column
// (summed over the band above and on the mat) is the dwell time of the head over that column: a
// box (the travel during the exposure) convolved with the head's own length, a trapezoid. Its
// width at half height is exactly the travel, whatever the head length, so:
//
//   pair      two neighbouring frames with complete streaks: speed = shift of the streak centre
//             (the head's position at mid-exposure) over the frame interval; no shutter
//             assumption. The exposure follows as travel / speed (an upper bound: when the
//             travel is shorter than the head, the half-height width is the head length).
//   exposure  one complete streak: speed = travel / exposure, the exposure taken as the frame
//             interval (indoor auto-exposure keeps the shutter open for most of the frame) unless
//             the caller knows better. An estimate, and labelled as one.
//
// Reference and noise. Darkening is measured against the per-pixel median of the frames around
// impact (the scene as it is now without what moves through it: the golfer's posture and the
// club where it was at takeaway cancel; the before frame is the fallback with few frames), as a
// share of the reference brightness (a head over a shadowed or dim mat darkens it by the same
// share). Each column's baseline is its median over those frames (the head covers a column in
// at most a couple of them), so shadows, dim corners and clutter do not look like streaks.
//
// Streak ends are mapped to mat centimetres along the line through the ball's depth (the head
// travels along it; mapping the raised head through the ground homography would give a false
// depth). The band reaches BAND_ABOVE_CM above the ground. A streak that runs off the image or
// out of the top of the band is marked truncated and is not used for speed.
import { applyH, homographyFrom4, matRectCm, pxPerCmAt, type Pt } from '../core/homography.ts';
import type { GrayFrame } from '../core/speed.ts';

/** How far above the ground (cm, at the mat) the band reaches. */
export const BAND_ABOVE_CM = 12;

export type StreakSighting = {
  t: number;
  /** half-height ends of the streak, image x */
  x0: number;
  x1: number;
  /** the same ends along the target line, mat cm */
  u0: number;
  u1: number;
  lengthCm: number;
  centreU: number;
  /** peak of the streak in noise units (its signal to noise) */
  plateau: number;
  truncated: boolean;
};

export type StreakEstimate = {
  speedMps: number | null;
  method: 'pair' | 'exposure' | 'none';
  /** the exposure used ('exposure') or implied by the pair ('pair'), seconds */
  exposureS: number;
  sightings: StreakSighting[];
};

export type StreakOptions = { exposureS?: number; /** frames either side of impact to look at */ frames?: number };

const median = (v: ArrayLike<number>) => {
  if (!v.length) return 0;
  const s = Array.from(v).sort((a, b) => a - b);
  return s[s.length >> 1];
};

type Geometry = { y0: number; y1: number; uAtX: (x: number) => number };

function geometry(H: number, corners: Pt[], matWcm: number, matDcm: number): Geometry {
  const Hm = homographyFrom4(matRectCm(matWcm, matDcm), corners);
  const ys = corners.map((p) => p.y);
  // band: from BAND_ABOVE_CM above the ground at the far edge (the head rises off the ground
  // either side of the low point) down to the near edge
  const ppc = pxPerCmAt(Hm, { x: matWcm / 2, y: matDcm / 2 });
  const y0 = Math.max(0, Math.floor(Math.min(...ys) - BAND_ABOVE_CM * ppc));
  const y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
  // image x -> u along the line through the ball depth (the head's height does not matter)
  const at = (u: number) => applyH(Hm, { x: u, y: matDcm / 2 }).x;
  const dir = at(4 * matWcm) > at(-3 * matWcm) ? 1 : -1;
  const uAtX = (x: number) => {
    let lo = -3 * matWcm, hi = 4 * matWcm;
    for (let k = 0; k < 40; k++) {
      const m = (lo + hi) / 2;
      if ((at(m) - x) * dir < 0) lo = m;
      else hi = m;
    }
    return (lo + hi) / 2;
  };
  return { y0, y1, uAtX };
}

type Profile = { mass: Float64Array; ySum: Float64Array; yMass: Float64Array };

/** Darkening mass per column of a frame against a reference, over the band; relative (a share of
 *  the reference brightness) or absolute grey levels. */
function profile(gray: Uint8Array, ref: Uint8Array, W: number, g: Geometry, relative = true): Profile {
  const mass = new Float64Array(W), ySum = new Float64Array(W), yMass = new Float64Array(W);
  for (let y = g.y0; y <= g.y1; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const d = relative ? ((ref[i] - gray[i]) * 128) / Math.max(24, ref[i]) : ref[i] - gray[i];
      if (d > 0) {
        mass[x] += d;
        // the streak's row: only clear darkening (the noise would pull it to the band centre)
        if (d > 10) {
          ySum[x] += d * y;
          yMass[x] += d;
        }
      }
    }
  return { mass, ySum, yMass };
}

/** 5-column moving average. */
function smooth5(v: Float64Array): Float64Array {
  const W = v.length, S = new Float64Array(W);
  for (let x = 0; x < W; x++) {
    let s = 0, n = 0;
    for (let k = Math.max(0, x - 2); k <= Math.min(W - 1, x + 2); k++) { s += v[k]; n++; }
    S[x] = s / n;
  }
  return S;
}

/**
 * The streak in a smoothed, baseline-subtracted column profile S, with the noise of each column
 * (`noise`, same units): runs are found on the noise-normalised profile, the half-height ends on
 * the mass itself (relative darkening is comparable across lit and shadowed columns, its noise
 * is not).
 */
function streakOf(t: number, S0: Float64Array, noise: Float64Array, p: Profile, W: number, g: Geometry, minPeak: number): StreakSighting | null {
  const S = new Float64Array(W);
  for (let x = 0; x < W; x++) S[x] = Math.max(0, S0[x]);
  const z = (x: number) => S[x] / noise[x];
  // runs of columns clearly above the noise (gaps of a few px allowed); in dim light a streak
  // breaks into pieces, so runs whose gap is short next to their lengths are joined; keep the
  // heaviest
  const on = (x: number) => z(x) > 3;
  const runs: { a: number; b: number }[] = [];
  for (let x = 0; x < W; ) {
    if (!on(x)) { x++; continue; }
    let a = x, b = x;
    for (let gap = 0; x < W && gap <= 4; x++) {
      if (on(x)) { b = x; gap = 0; } else gap++;
    }
    const prev = runs[runs.length - 1];
    if (prev && b - a >= 6 && prev.b - prev.a >= 6 && a - prev.b <= 0.2 * (b - prev.a)) prev.b = b;
    else runs.push({ a, b });
  }
  let best: { a: number; b: number; m: number } | null = null;
  for (const r of runs) {
    let m = 0;
    for (let k = r.a; k <= r.b; k++) m += S[k];
    if (!best || m > best.m) best = { ...r, m };
  }
  if (!best || best.b - best.a < 3) return null;
  const { a, b } = best;
  let peak = 0, zPeak = 0;
  for (let x = a; x <= b; x++) { peak = Math.max(peak, S[x]); zPeak = Math.max(zPeak, z(x)); }
  if (zPeak < minPeak) return null;
  const top: number[] = [];
  for (let x = a; x <= b; x++) if (S[x] >= 0.5 * peak) top.push(S[x]);
  const plateau = median(top);
  const half = 0.5 * plateau;
  // outermost half-height crossings, linearly interpolated
  let xl = a, xr = b;
  for (let x = a; x <= b; x++) if (S[x] >= half) { xl = x > 0 ? x - 1 + (half - S[x - 1]) / (S[x] - S[x - 1] || 1) : x; break; }
  for (let x = b; x >= a; x--) if (S[x] >= half) { xr = x < W - 1 ? x + (S[x] - half) / (S[x] - S[x + 1] || 1) : x; break; }
  const yAt = (x: number) => {
    let m = 0, s = 0;
    for (let k = Math.max(a, Math.round(x) - 2); k <= Math.min(b, Math.round(x) + 2); k++) { m += p.yMass[k]; s += p.ySum[k]; }
    return m > 0 ? s / m : (g.y0 + g.y1) / 2;
  };
  const yl = yAt(xl), yr = yAt(xr);
  const truncated = a <= 1 || b >= W - 2 || yl < g.y0 + 2 || yr < g.y0 + 2;
  // pixel centres are at +0.5
  const u0 = g.uAtX(xl + 0.5), u1 = g.uAtX(xr + 0.5);
  return { t, x0: xl, x1: xr, u0, u1, lengthCm: Math.abs(u1 - u0), centreU: (u0 + u1) / 2, plateau: zPeak, truncated };
}

/**
 * The streak in one frame against one reference (the before frame, or a still of the scene),
 * with a baseline from the column distribution (null if nothing dark moved across the band).
 */
export function findStreak(f: GrayFrame, ref: Uint8Array, corners: Pt[], matWcm: number, matDcm: number): StreakSighting | null {
  const W = f.width;
  const g = geometry(f.height, corners, matWcm, matDcm);
  // absolute darkening: one noise level for all columns cannot cover the amplified noise of
  // relative darkening over dark clothes and shadows
  const p = profile(f.gray, ref, W, g, false);
  // baseline and noise from the lower part of the column distribution (a long streak can cover
  // half the columns)
  const S = smooth5(p.mass);
  const sc = Array.from(S).sort((x, y) => x - y);
  const qs = (k: number) => sc[Math.floor(k * (sc.length - 1))];
  const noise = new Float64Array(W).fill(Math.max(1, (qs(0.3) - qs(0.05)) / 1.12));
  const base = qs(0.3);
  for (let x = 0; x < W; x++) S[x] -= base;
  // one frame, noise from the column spread: a stricter gate
  return streakOf(f.t, S, noise, p, W, g, 8);
}

/** Per-pixel median of a few grey frames (the scene without what moves through it). */
export function medianFrame(frames: GrayFrame[]): Uint8Array {
  const n = frames.length, out = new Uint8Array(frames[0].gray.length), v = new Uint8Array(n);
  for (let i = 0; i < out.length; i++) {
    for (let k = 0; k < n; k++) v[k] = frames[k].gray[i];
    v.sort();
    out[i] = v[n >> 1];
  }
  return out;
}

/** Clubhead speed from the streaks in the frames around impact (see the header). */
/** shortest single streak the exposure method trusts, cm (longer than a club head) */
export const MIN_EXPOSURE_STREAK_CM = 15;

export function streakSpeed(frames: GrayFrame[], before: Uint8Array, corners: Pt[], matWcm: number, matDcm: number, impactT: number, opts: StreakOptions = {}): StreakEstimate {
  const dts: number[] = [];
  for (let i = 1; i < frames.length; i++) if (frames[i].t > frames[i - 1].t) dts.push(frames[i].t - frames[i - 1].t);
  const dt = median(dts) || 1 / 60;
  const span = (opts.frames ?? 2.5) * dt;
  const exposureS = opts.exposureS ?? dt;
  const sightings: StreakSighting[] = [];
  const look = frames.filter((f) => Math.abs(f.t - impactT) <= span);
  if (!look.length) return { speedMps: null, method: 'none', exposureS, sightings };
  const W = look[0].width;
  const g = geometry(look[0].height, corners, matWcm, matDcm);
  const win = frames.filter((f) => Math.abs(f.t - impactT) <= span + 2 * dt);
  if (win.length >= 5) {
    const still = medianFrame(win);
    const profs = win.map((f) => {
      const p = profile(f.gray, still, W, g);
      return { t: f.t, p, S: smooth5(p.mass) };
    });
    // per-column baseline and noise across the frames
    const base = new Float64Array(W), dev = new Float64Array(W);
    const col = new Float64Array(profs.length);
    for (let x = 0; x < W; x++) {
      for (let k = 0; k < profs.length; k++) col[k] = profs[k].S[x];
      base[x] = median(col);
      for (let k = 0; k < profs.length; k++) col[k] = Math.abs(profs[k].S[x] - base[x]);
      dev[x] = 1.4826 * median(col);
    }
    // a floor for columns that happen to be very quiet
    const floor = Math.max(1, 0.5 * median(dev));
    const noise = new Float64Array(W);
    for (let x = 0; x < W; x++) noise[x] = Math.max(floor, dev[x]);
    for (const { t, p, S } of profs) {
      if (Math.abs(t - impactT) > span) continue;
      const P = new Float64Array(W);
      for (let x = 0; x < W; x++) P[x] = S[x] - base[x];
      const st = streakOf(t, P, noise, p, W, g, 6);
      if (st) sightings.push(st);
    }
  } else
    for (const f of look) {
      const s = findStreak(f, before, corners, matWcm, matDcm);
      if (s) sightings.push(s);
    }
  const ok = sightings.filter((s) => !s.truncated && s.lengthCm > 1);
  const plausible = (v: number) => v >= 3 && v <= 75;
  // pair of neighbouring complete streaks nearest the impact
  let best: { v: number; gap: number; len: number } | null = null;
  for (let i = 1; i < ok.length; i++) {
    const gp = ok[i].t - ok[i - 1].t;
    if (gp <= 0 || gp > 1.5 * dt) continue;
    // same shutter, about the same speed: the two streaks must be about as long (a streak that
    // rises out of the band or off the ground is shorter and its centre is wrong)
    const la = ok[i - 1].lengthCm, lb = ok[i].lengthCm;
    if (Math.min(la, lb) < 0.75 * Math.max(la, lb)) continue;
    const v = Math.abs(ok[i].centreU - ok[i - 1].centreU) / 100 / gp;
    const gap = Math.abs((ok[i].t + ok[i - 1].t) / 2 - impactT);
    if (plausible(v) && (!best || gap < best.gap)) best = { v, gap, len: (la + lb) / 2 };
  }
  if (best) return { speedMps: best.v, method: 'pair', exposureS: best.len / 100 / best.v, sightings };
  // the exposures that cover (or nearly cover) the impact; the longest complete streak among them
  // (a streak that rose out of the band at one end is shorter, never longer)
  const covers = ok.filter((s) => Math.abs(s.t - exposureS / 2 - impactT) <= exposureS / 2 + 0.75 * dt);
  let one: StreakSighting | null = null;
  if (covers.length) for (const s of covers) { if (!one || s.lengthCm > one.lengthCm) one = s; }
  else for (const s of ok) if (!one || Math.abs(s.t - exposureS / 2 - impactT) < Math.abs(one.t - exposureS / 2 - impactT)) one = s;
  // a club head is 10-12 cm heel to toe: when the travel is shorter than the head the half-height
  // width is the head length, not the travel, so a short single streak says nothing about speed
  if (one && one.lengthCm >= MIN_EXPOSURE_STREAK_CM) {
    const v = one.lengthCm / 100 / exposureS;
    if (plausible(v)) return { speedMps: v, method: 'exposure', exposureS, sightings };
  }
  return { speedMps: null, method: 'none', exposureS, sightings };
}
