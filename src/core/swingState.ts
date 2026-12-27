// Swing state machine on wrist geometry (pure, no DOM).
//
//   IDLE -> ADDRESS        hands near hip height and still for `addressHoldS` (snapshot the mat, chime)
//   ADDRESS -> BACKSWING   hands rise clearly above the address position (takeaway time is back-tracked)
//   BACKSWING -> DOWNSWING hands drop clearly below their highest point (top = refined minimum)
//   DOWNSWING -> FOLLOW_THROUGH  hands sweep back through the address position (impact)
//   FOLLOW_THROUGH -> PROCESS    `afterS` after impact, so the club has cleared the mat (after frame)
//   PROCESS -> IDLE        finishProcessing()
//
// Coordinates: X = x * aspect * side, Y = y (normalized image y, down). side = +1 for a
// right-hander (target is image right in the unmirrored face-on frame), -1 for a left-hander,
// so +X always points at the target. Lengths are in torso units T (shoulder centre to hip centre).

export type SwingState = 'IDLE' | 'ADDRESS' | 'BACKSWING' | 'DOWNSWING' | 'FOLLOW_THROUGH' | 'PROCESS';
type Lm = { x: number; y: number; visibility?: number };

export type SwingTiming = {
  addressT: number;
  takeawayT: number;
  topT: number;
  impactT: number;
  backswingS: number;
  downswingS: number;
  /** backswing time / downswing time (about 3 for most good players) */
  tempo: number;
  /** head (nose) and hip-centre movement towards the target, address to impact, torso units */
  swayHead: number;
  swayHip: number;
  /** torso length in normalized image-y units at address */
  torso: number;
  /** peak lead-wrist speed in the 0.1 s before impact, torso units per second */
  handSpeedPeak: number;
  /** hands' angular speed about the shoulder centre at impact, rad/s */
  handOmega: number;
  addressLandmarks: Lm[];
  impactLandmarks: Lm[];
};

export type SwingEvent =
  | { type: 'address'; t: number }
  | { type: 'takeaway'; t: number; detectedAt: number }
  | { type: 'top'; t: number; detectedAt: number }
  | { type: 'impact'; t: number; detectedAt: number; timing: SwingTiming }
  | { type: 'after'; t: number; timing: SwingTiming }
  | { type: 'idle'; t: number; reason: string };

export type SwingOptions = {
  aspect: number;
  handedness: 'right' | 'left';
  addressHoldS: number;
  afterS: number;
  stillSpeed: number;
  lostS: number;
};

type Sample = { t: number; X: number; Y: number; noseX: number; hipX: number; leadX: number; leadY: number; shX: number; shY: number; lm: Lm[] };

const NOSE = 0, LSH = 11, RSH = 12, LWR = 15, RWR = 16, LHIP = 23, RHIP = 24;

export class SwingStateMachine {
  state: SwingState = 'IDLE';
  readonly opts: SwingOptions;
  private hist: Sample[] = [];
  private stillSince = -1;
  private lostSince = -1;
  private torso = 0;
  private addr: { X: number; Y: number; t: number; sample: Sample } | null = null;
  private takeawayT = 0;
  private top: { t: number; Y: number; i: number } | null = null;
  private impact: { t: number; sample: Sample } | null = null;
  private timing: SwingTiming | null = null;
  private stateSince = 0;

  constructor(opts: Partial<SwingOptions> = {}) {
    this.opts = { aspect: 16 / 9, handedness: 'right', addressHoldS: 1.0, afterS: 0.5, stillSpeed: 0.6, lostS: 0.5, ...opts };
  }

  get lastTiming() {
    return this.timing;
  }

  finishProcessing() {
    if (this.state === 'PROCESS') this.reset(this.hist[this.hist.length - 1]?.t ?? 0);
  }

  reset(t = 0) {
    this.state = 'IDLE';
    this.stateSince = t;
    this.stillSince = -1;
    this.addr = null;
    this.top = null;
    this.impact = null;
  }

  private sample(t: number, lm: Lm[]): Sample | null {
    const v = (i: number) => (lm[i]?.visibility ?? 1) > 0.3;
    if (!v(LWR) || !v(RWR) || !v(LSH) || !v(RSH) || !v(LHIP) || !v(RHIP)) return null;
    const side = this.opts.handedness === 'right' ? 1 : -1;
    const X = (x: number) => x * this.opts.aspect * side;
    const lead = this.opts.handedness === 'right' ? LWR : RWR;
    return {
      t,
      X: X((lm[LWR].x + lm[RWR].x) / 2),
      Y: (lm[LWR].y + lm[RWR].y) / 2,
      noseX: X(lm[NOSE].x),
      hipX: X((lm[LHIP].x + lm[RHIP].x) / 2),
      leadX: X(lm[lead].x),
      leadY: lm[lead].y,
      shX: X((lm[LSH].x + lm[RSH].x) / 2),
      shY: (lm[LSH].y + lm[RSH].y) / 2,
      lm,
    };
  }

  private torsoOf(lm: Lm[]) {
    const dx = ((lm[LSH].x + lm[RSH].x) / 2 - (lm[LHIP].x + lm[RHIP].x) / 2) * this.opts.aspect;
    const dy = (lm[LSH].y + lm[RSH].y) / 2 - (lm[LHIP].y + lm[RHIP].y) / 2;
    return Math.hypot(dx, dy);
  }

  /** Mean hand position over the last `win` seconds. */
  private mean(win: number) {
    const now = this.hist[this.hist.length - 1].t;
    let X = 0, Y = 0, n = 0;
    for (let i = this.hist.length - 1; i >= 0 && this.hist[i].t >= now - win; i--) {
      X += this.hist[i].X;
      Y += this.hist[i].Y;
      n++;
    }
    return { X: X / n, Y: Y / n };
  }

  private speed(win = 0.15) {
    const h = this.hist;
    const b = h[h.length - 1];
    let a = b;
    for (let i = h.length - 2; i >= 0; i--) {
      a = h[i];
      if (b.t - a.t >= win) break;
    }
    const dt = b.t - a.t;
    return dt > 0 ? Math.hypot(b.X - a.X, b.Y - a.Y) / dt / (this.torso || 1) : 0;
  }

  update(t: number, lm: Lm[] | null): SwingEvent[] {
    const ev: SwingEvent[] = [];
    const s = lm ? this.sample(t, lm) : null;
    if (!s) {
      if (this.lostSince < 0) this.lostSince = t;
      const active = this.state === 'ADDRESS' || this.state === 'BACKSWING' || this.state === 'DOWNSWING';
      if (active && t - this.lostSince > this.opts.lostS) {
        this.reset(t);
        ev.push({ type: 'idle', t, reason: 'golfer lost' });
      }
      if (this.state === 'FOLLOW_THROUGH') this.followThrough(t, ev);
      this.stillSince = -1;
      return ev;
    }
    this.lostSince = -1;
    this.hist.push(s);
    while (this.hist.length > 2 && this.hist[0].t < t - 8) this.hist.shift();
    const T = this.torsoOf(s.lm);
    if (this.state === 'IDLE' || this.state === 'ADDRESS') this.torso = this.torso ? this.torso * 0.9 + T * 0.1 : T;
    const Tn = this.torso;
    const hipY = (s.lm[LHIP].y + s.lm[RHIP].y) / 2;

    switch (this.state) {
      case 'IDLE':
      case 'ADDRESS': {
        const inZone = s.Y > hipY - 0.35 * Tn && Math.abs(s.X - s.hipX) < 0.9 * Tn;
        const still = this.speed() < this.opts.stillSpeed;
        if (this.state === 'IDLE') {
          if (inZone && still) {
            if (this.stillSince < 0) this.stillSince = t;
            if (t - this.stillSince >= this.opts.addressHoldS) {
              const m = this.mean(0.3);
              this.addr = { X: m.X, Y: m.Y, t, sample: s };
              this.state = 'ADDRESS';
              this.stateSince = t;
              ev.push({ type: 'address', t });
            }
          } else this.stillSince = -1;
          break;
        }
        // ADDRESS
        const a = this.addr!;
        if (still && inZone) {
          // follow small settling moves while standing still
          const m = this.mean(0.3);
          a.X = m.X;
          a.Y = m.Y;
          a.sample = s;
        }
        const rise = (a.Y - s.Y) / Tn;
        const disp = Math.hypot(s.X - a.X, s.Y - a.Y) / Tn;
        if (rise > 0.25) {
          this.takeawayT = this.backtrackTakeaway(a);
          this.state = 'BACKSWING';
          this.stateSince = t;
          this.top = { t: s.t, Y: s.Y, i: this.hist.length - 1 };
          ev.push({ type: 'takeaway', t: this.takeawayT, detectedAt: t });
        } else if (disp > 1.0 || !inZone) {
          this.reset(t);
          ev.push({ type: 'idle', t, reason: 'left address' });
        }
        break;
      }
      case 'BACKSWING': {
        const top = this.top!;
        if (s.Y < top.Y) {
          top.Y = s.Y;
          top.t = s.t;
          top.i = this.hist.length - 1;
        }
        if ((s.Y - top.Y) / Tn > 0.5) {
          top.t = this.topTime(top.i, top.Y);
          this.state = 'DOWNSWING';
          this.stateSince = t;
          ev.push({ type: 'top', t: top.t, detectedAt: t });
        } else if (t - this.stateSince > 3) {
          this.reset(t);
          ev.push({ type: 'idle', t, reason: 'backswing timeout' });
        }
        break;
      }
      case 'DOWNSWING': {
        const a = this.addr!;
        const prev = this.hist[this.hist.length - 2];
        const low = s.Y > a.Y - 0.6 * Tn;
        if (prev && low && prev.X < a.X && s.X >= a.X) {
          // hands sweep back through the address position: impact (linear interpolation)
          const k = (a.X - prev.X) / (s.X - prev.X || 1e-9);
          this.setImpact(prev.t + k * (s.t - prev.t), s, t, ev);
        } else if (prev && low && s.Y < prev.Y - 0.02 * Tn && s.X > a.X - 0.5 * Tn) {
          // fallback: the hands passed their lowest point (bottom of the arc)
          let iMax = this.hist.length - 1;
          for (let i = this.hist.length - 1; i >= 0 && this.hist[i].t >= this.top!.t; i--) if (this.hist[i].Y > this.hist[iMax].Y) iMax = i;
          this.setImpact(this.refineExtremum(iMax, 'Y'), s, t, ev);
        } else if (t - this.stateSince > 1.0) {
          this.reset(t);
          ev.push({ type: 'idle', t, reason: 'downswing timeout' });
        }
        break;
      }
      case 'FOLLOW_THROUGH':
        this.followThrough(t, ev);
        break;
      case 'PROCESS':
        break;
    }
    return ev;
  }

  private followThrough(t: number, ev: SwingEvent[]) {
    if (this.impact && t >= this.impact.t + this.opts.afterS) {
      this.state = 'PROCESS';
      this.stateSince = t;
      ev.push({ type: 'after', t, timing: this.timing! });
    }
  }

  private setImpact(tImpact: number, s: Sample, t: number, ev: SwingEvent[]) {
    const a = this.addr!;
    const Tn = this.torso;
    this.impact = { t: tImpact, sample: s };
    // sample nearest the impact time for sway
    let near = s;
    for (const h of this.hist) if (Math.abs(h.t - tImpact) < Math.abs(near.t - tImpact)) near = h;
    // peak lead-wrist speed in the 0.1 s before impact and hand angular speed about the shoulders
    let peak = 0;
    let omega = 0;
    for (let i = 1; i < this.hist.length; i++) {
      const p = this.hist[i - 1], q = this.hist[i];
      if (q.t < tImpact - 0.1 || p.t > tImpact + 0.02) continue;
      const dt = q.t - p.t;
      if (dt <= 0) continue;
      peak = Math.max(peak, Math.hypot(q.leadX - p.leadX, q.leadY - p.leadY) / dt / Tn);
      const ang = (x: Sample) => Math.atan2(x.X - x.shX, x.Y - x.shY);
      let da = ang(q) - ang(p);
      if (da > Math.PI) da -= 2 * Math.PI;
      if (da < -Math.PI) da += 2 * Math.PI;
      omega = Math.max(omega, Math.abs(da) / dt);
    }
    const backswingS = this.top!.t - this.takeawayT;
    const downswingS = tImpact - this.top!.t;
    this.timing = {
      addressT: a.t,
      takeawayT: this.takeawayT,
      topT: this.top!.t,
      impactT: tImpact,
      backswingS,
      downswingS,
      tempo: downswingS > 0 ? backswingS / downswingS : 0,
      swayHead: (near.noseX - a.sample.noseX) / Tn,
      swayHip: (near.hipX - a.sample.hipX) / Tn,
      torso: Tn,
      handSpeedPeak: peak,
      handOmega: omega,
      addressLandmarks: a.sample.lm,
      impactLandmarks: near.lm,
    };
    this.state = 'FOLLOW_THROUGH';
    this.stateSince = t;
    ev.push({ type: 'impact', t: tImpact, detectedAt: t, timing: this.timing });
    this.followThrough(t, ev);
  }

  /** Start of the takeaway. Hands accelerate from rest, so near the start the displacement grows
   *  about as (t - t0)^2: take the times it crosses 0.05 T and 0.2 T and extrapolate back to zero. */
  private backtrackTakeaway(a: { X: number; Y: number; t: number }) {
    const h = this.hist;
    const d = (i: number) => Math.hypot(h[i].X - a.X, h[i].Y - a.Y) / this.torso;
    const cross = (level: number) => {
      for (let i = h.length - 1; i >= 1; i--) {
        if (h[i].t < a.t - 1) break;
        const d0 = d(i - 1), d1 = d(i);
        if (d0 < level && d1 >= level) return h[i - 1].t + ((level - d0) / (d1 - d0)) * (h[i].t - h[i - 1].t);
      }
      return NaN;
    };
    const t1 = cross(0.05), t2 = cross(0.2);
    if (!Number.isFinite(t1) || !Number.isFinite(t2) || t2 <= t1) return Number.isFinite(t1) ? t1 : a.t;
    const t0 = t1 - (t2 - t1) / (Math.sqrt(0.2 / 0.05) - 1);
    return Math.max(a.t - 0.5, Math.min(t1, t0));
  }

  /** Top of the backswing. Pose jitters while the hands hover at the top, so the minimum itself is
   *  a poor clock. The descent is fast and clean: near the top the drop grows as (t - top)^2, so
   *  take the times the hands pass 0.15 T and 0.45 T below the (smoothed) highest point and
   *  extrapolate back to zero drop. Falls back to the smoothed minimum. */
  private topTime(iMin: number, _yMin: number): number {
    const h = this.hist;
    const half = 0.05;
    const sm = (i: number) => {
      let sum = 0, n = 0;
      for (let j = i; j >= 0 && h[i].t - h[j].t <= half + 1e-9; j--) { sum += h[j].Y; n++; }
      for (let j = i + 1; j < h.length && h[j].t - h[i].t <= half + 1e-9; j++) { sum += h[j].Y; n++; }
      return sum / n;
    };
    let lo = iMin;
    while (lo > 0 && h[lo - 1].t >= this.takeawayT) lo--;
    let best = iMin, bestY = Infinity;
    for (let i = lo; i < h.length; i++) {
      const y = sm(i);
      if (y < bestY) { bestY = y; best = i; }
    }
    const T = this.torso;
    const cross = (level: number) => {
      for (let i = best + 1; i < h.length; i++) {
        const d0 = (h[i - 1].Y - bestY) / T, d1 = (h[i].Y - bestY) / T;
        if (d0 < level && d1 >= level) return h[i - 1].t + ((level - d0) / (d1 - d0)) * (h[i].t - h[i - 1].t);
      }
      return NaN;
    };
    const L1 = 0.08, L2 = 0.3;
    const t1 = cross(L1), t2 = cross(L2);
    if (Number.isFinite(t1) && Number.isFinite(t2) && t2 > t1) {
      const top = t1 - ((t2 - t1) * Math.sqrt(L1)) / (Math.sqrt(L2) - Math.sqrt(L1));
      return Math.max(h[lo].t, Math.min(t1, top));
    }
    return h[best].t;
  }

  /** Sub-frame time of an extremum of Y at history index i (parabola through 3 samples). */
  private refineExtremum(i: number, key: 'Y'): number {
    const h = this.hist;
    if (i <= 0 || i >= h.length - 1) return h[i].t;
    const y0 = h[i - 1][key], y1 = h[i][key], y2 = h[i + 1][key];
    const den = y0 - 2 * y1 + y2;
    if (Math.abs(den) < 1e-12) return h[i].t;
    const off = (0.5 * (y0 - y2)) / den; // in samples, within [-0.5, 0.5] for a true extremum
    const k = Math.max(-0.5, Math.min(0.5, off));
    const dt = k >= 0 ? h[i + 1].t - h[i].t : h[i].t - h[i - 1].t;
    return h[i].t + k * dt;
  }
}
