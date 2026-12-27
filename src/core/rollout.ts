// Roll-out after landing: bounces then a roll, from the landing velocity and the backspin left.
// A rigid-ball impact model after Penner (2002, "The run of a golf ball"), with turf losses:
//   normal:     v_n' = e * v_n
//   tangential: friction (mu) drives the ball towards rolling, v_roll = (5 v_t - 2 r w) / 7 for a
//               solid sphere (w = backspin, rad/s); if the friction impulse mu (1 + e) v_n is not
//               enough to reach it, the ball keeps sliding and loses only that impulse. Steep
//               landings plug into the turf: v_t' *= 1 - plug * sin(impact angle).
//   then hops (ballistic, no air) until the bounce is small, then a roll with deceleration
//   muRoll * g (a fairway at Stimp ~5 is muRoll ~ 0.1-0.2). Backspin can make v_t' negative:
//   the ball checks and spins back a little.
// Modelled numbers, tuned to typical tour roll (driver ~15-25 yd, mid irons a few yards,
// wedges about zero) on a normal fairway.
import { BALL, G, type Flight, type Launch } from './rk4.ts';

export type Surface = 'firm' | 'normal' | 'soft';
export type Turf = { e: number; mu: number; plug: number; muRoll: number };
export const TURF: Record<Surface, Turf> = {
  firm: { e: 0.38, mu: 0.42, plug: 0.6, muRoll: 0.17 },
  normal: { e: 0.3, mu: 0.5, plug: 0.72, muRoll: 0.26 },
  soft: { e: 0.2, mu: 0.6, plug: 0.85, muRoll: 0.4 },
};

export type RollOut = { rollM: number; totalM: number; restX: number; restZ: number; bounces: number; surface: Surface };

export function rollOut(f: Flight, launch?: Launch, surface: Surface = 'normal'): RollOut {
  const t = TURF[surface];
  const r = BALL.radiusM;
  const L = f.landing;
  let vt = Math.hypot(L.vx, L.vz);
  const dirX = vt > 1e-9 ? L.vx / vt : 1, dirZ = vt > 1e-9 ? L.vz / vt : 0;
  let vn = Math.max(0, -L.vy);
  let w = ((L.spinRpm || launch?.spinRpm || 0) * 2 * Math.PI) / 60; // backspin, + opposes the roll
  let d = 0, bounces = 0;
  while (bounces < 8 && vn > 0.4) {
    const angle = Math.atan2(vn, Math.abs(vt));
    const vRoll = (5 * vt - 2 * r * w) / 7;
    const dv = t.mu * (1 + t.e) * vn;
    if (Math.abs(vt - vRoll) <= dv) {
      vt = vRoll;
      w = -vt / r;
    } else {
      const s = Math.sign(vt - vRoll);
      vt -= s * dv;
      w -= (s * 5 * dv) / (2 * r);
    }
    vt *= 1 - t.plug * Math.sin(angle);
    vn *= t.e;
    bounces++;
    d += vt * ((2 * vn) / G);
  }
  // roll: rolling without slipping from here
  const vRoll = bounces === 0 ? (5 * vt - 2 * r * w) / 7 : vt;
  d += (Math.sign(vRoll) * vRoll * vRoll) / (2 * t.muRoll * G);
  const restX = f.carryM + d * dirX, restZ = f.offlineM + d * dirZ;
  return { rollM: d, totalM: f.carryM + d, restX, restZ, bounces, surface };
}
