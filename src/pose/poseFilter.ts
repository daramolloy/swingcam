// Pose robustness between the landmarker and the swing state machine (pure, no DOM).
//
// Per frame, for every landmark:
//   1. Confidence gate: visibility below `minVisibility` counts as not seen.
//   2. Glitch gate: a jump faster than `maxSpeed` (normalized image units per second, measured from
//      the last accepted position) is a one-frame mis-detection and is not seen either, unless it
//      persists for `glitchFrames` frames (then the joint really is there).
//   3. Hidden wrist: in a golf grip the hands are together, so a wrist that is not seen while the
//      other one is gets the other's position plus their last known offset.
//   4. Short occlusion: a joint not seen for at most `holdS` keeps its last filtered position
//      (flagged with visibility HELD_VIS); after that it is missing (visibility 0).
//   5. One-Euro filter (Casiez et al. 2012) on x and y: strong smoothing at rest, little lag in the
//      fast downswing (the cutoff rises with speed).
// If a core joint (shoulders, hips, wrists) is missing the frame has no usable pose: null.
//
// update() returns a fresh array each frame (the swing machine keeps references to past frames).

import type { Landmark } from './pose.ts';

export type PoseFilterOptions = {
  minVisibility: number;
  holdS: number;
  maxSpeed: number;
  glitchFrames: number;
  /** One-Euro: minimum cutoff (Hz), speed coefficient, derivative cutoff (Hz) */
  minCutoff: number;
  beta: number;
  dCutoff: number;
};

export const DEFAULT_POSE_FILTER: PoseFilterOptions = { minVisibility: 0.5, holdS: 0.25, maxSpeed: 12, glitchFrames: 3, minCutoff: 1.2, beta: 12, dCutoff: 4 };

/** Visibility given to a held joint and to a wrist filled from its partner (above the swing machine's 0.3 gate). */
export const HELD_VIS = 0.4;
export const FILLED_VIS = 0.5;

const LSH = 11, RSH = 12, LWR = 15, RWR = 16, LHIP = 23, RHIP = 24;
export const CORE_JOINTS = [LSH, RSH, LWR, RWR, LHIP, RHIP];
const N = 33;

const alpha = (cutoff: number, dt: number) => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
};

export class PoseFilter {
  readonly opts: PoseFilterOptions;
  /** share of the core joints measured (not held, filled or missing) in the last frame, 0..1 */
  quality = 0;
  private lastT = -1;
  private fx = new Float64Array(N);
  private fy = new Float64Array(N);
  private dx = new Float64Array(N);
  private dy = new Float64Array(N);
  /** last accepted raw position and its time */
  private ax = new Float64Array(N);
  private ay = new Float64Array(N);
  private aT = new Float64Array(N).fill(-Infinity);
  private glitch = new Uint8Array(N);
  private init = new Uint8Array(N);
  private wristOff = { x: 0, y: 0, ok: false }; // rWrist - lWrist

  constructor(opts: Partial<PoseFilterOptions> = {}) {
    this.opts = { ...DEFAULT_POSE_FILTER, ...opts };
  }

  reset() {
    this.lastT = -1;
    this.init.fill(0);
    this.aT.fill(-Infinity);
    this.glitch.fill(0);
    this.wristOff.ok = false;
    this.quality = 0;
  }

  update(t: number, lms: Landmark[] | null): Landmark[] | null {
    const o = this.opts;
    const dt = this.lastT >= 0 && t > this.lastT ? t - this.lastT : 1 / 60;
    this.lastT = t;
    const seen = new Uint8Array(N);
    const px = new Float64Array(N), py = new Float64Array(N);
    if (lms) {
      for (let i = 0; i < N && i < lms.length; i++) {
        const l = lms[i];
        if (!l || !((l.visibility ?? 1) >= o.minVisibility) || !Number.isFinite(l.x) || !Number.isFinite(l.y)) continue;
        if (Number.isFinite(this.aT[i])) {
          const v = Math.hypot(l.x - this.ax[i], l.y - this.ay[i]) / Math.max(dt, t - this.aT[i]);
          if (v > o.maxSpeed && ++this.glitch[i] < o.glitchFrames) continue;
        }
        this.glitch[i] = 0;
        seen[i] = 1;
        px[i] = l.x;
        py[i] = l.y;
        this.ax[i] = l.x;
        this.ay[i] = l.y;
        this.aT[i] = t;
      }
    }
    // hidden wrist from its partner
    const filled = new Uint8Array(N);
    if (seen[LWR] && seen[RWR]) {
      this.wristOff.x = px[RWR] - px[LWR];
      this.wristOff.y = py[RWR] - py[LWR];
      this.wristOff.ok = true;
    } else if (this.wristOff.ok && (seen[LWR] || seen[RWR])) {
      const [have, miss, k] = seen[LWR] ? [LWR, RWR, 1] : [RWR, LWR, -1];
      px[miss] = px[have] + k * this.wristOff.x;
      py[miss] = py[have] + k * this.wristOff.y;
      filled[miss] = 1;
    }
    let measured = 0;
    for (const j of CORE_JOINTS) measured += seen[j];
    this.quality = measured / CORE_JOINTS.length;

    const out: Landmark[] = new Array(N);
    let usable = true;
    for (let i = 0; i < N; i++) {
      const src = lms?.[i];
      const z = src?.z ?? 0;
      if (seen[i] || filled[i]) {
        if (!this.init[i]) {
          this.fx[i] = px[i];
          this.fy[i] = py[i];
          this.dx[i] = 0;
          this.dy[i] = 0;
          this.init[i] = 1;
        } else {
          const ad = alpha(o.dCutoff, dt);
          this.dx[i] += ad * ((px[i] - this.fx[i]) / dt - this.dx[i]);
          this.dy[i] += ad * ((py[i] - this.fy[i]) / dt - this.dy[i]);
          const a = alpha(o.minCutoff + o.beta * Math.hypot(this.dx[i], this.dy[i]), dt);
          this.fx[i] += a * (px[i] - this.fx[i]);
          this.fy[i] += a * (py[i] - this.fy[i]);
        }
        out[i] = { x: this.fx[i], y: this.fy[i], z, visibility: seen[i] ? (src?.visibility ?? 1) : FILLED_VIS };
      } else if (this.init[i] && t - this.aT[i] <= o.holdS) {
        out[i] = { x: this.fx[i], y: this.fy[i], z, visibility: HELD_VIS };
      } else {
        out[i] = { x: this.init[i] ? this.fx[i] : (src?.x ?? 0), y: this.init[i] ? this.fy[i] : (src?.y ?? 0), z, visibility: 0 };
        if (CORE_JOINTS.includes(i)) usable = false;
      }
    }
    return usable ? out : null;
  }
}

export type HandednessGuess = { handedness: 'right' | 'left'; confidence: number };

/**
 * Handedness from the backswing: face-on and unmirrored, a right-hander takes the hands to image
 * left of the hips at the top, a left-hander to image right. Confidence 0..1 grows with how far
 * the hands rose (a real backswing) and how far they went to the side.
 */
export function inferHandedness(samples: { t: number; lm: { x: number; y: number; visibility?: number }[] }[]): HandednessGuess {
  const ok = samples.filter((s) => CORE_JOINTS.every((j) => (s.lm[j]?.visibility ?? 1) > 0.3));
  if (ok.length < 5) return { handedness: 'right', confidence: 0 };
  const hand = (s: (typeof ok)[number]) => ({ x: (s.lm[LWR].x + s.lm[RWR].x) / 2, y: (s.lm[LWR].y + s.lm[RWR].y) / 2 });
  const torso = (s: (typeof ok)[number]) => Math.hypot((s.lm[LSH].x + s.lm[RSH].x - s.lm[LHIP].x - s.lm[RHIP].x) / 2, (s.lm[LSH].y + s.lm[RSH].y - s.lm[LHIP].y - s.lm[RHIP].y) / 2);
  let low = ok[0], top = ok[0];
  for (const s of ok) {
    if (hand(s).y > hand(low).y) low = s;
    if (hand(s).y < hand(top).y) top = s;
  }
  const T = torso(low) || 1;
  const rise = (hand(low).y - hand(top).y) / T;
  const hipX = (top.lm[LHIP].x + top.lm[RHIP].x) / 2;
  const side = (hand(top).x - hipX) / T;
  const confidence = Math.min(1, Math.abs(side) / 0.35) * Math.min(1, Math.max(0, (rise - 0.3) / 0.7));
  return { handedness: side < 0 ? 'right' : 'left', confidence };
}
