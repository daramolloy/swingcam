// Golf ball aerodynamic coefficients as a function of spin ratio S = r * omega / v and Reynolds
// number Re = rho * v * D / mu (no constants). The shape follows the wind-tunnel literature:
//   - dimpled balls have their drag crisis around Re 4e4-7e4 (Bearman & Harvey 1976); above it
//     Cd is about 0.21-0.27 and rises with spin ratio (Smits & Smith 1994: Cd ~ 0.24 + 0.18 S);
//     below it Cd climbs towards the smooth-sphere ~0.5. A logistic blend keeps it continuous.
//   - lift rises with spin ratio and saturates (Cl ~ 0.15-0.3 at S 0.1-0.3), and is weaker below
//     the drag crisis.
// The coefficients are then tuned (scripts/fit-aero.mjs) so the TrackMan PGA Tour averages carry
// to their published carry and max height; tests/unit/v2-physics.test.ts checks that.

export const BALL_D = 0.04267;
export const AIR_MU = 1.81e-5; // dynamic viscosity of air at 15-20 C, Pa s
export const AIR_RHO = 1.204;

export type AeroParams = {
  cd0: number; // supercritical drag at S = 0
  cdS: number; // drag rise per unit spin ratio
  cdRe: number; // extra drag towards the low end of the supercritical range (x 1e5 / Re)
  cdSub: number; // subcritical (pre-crisis) drag
  reCrit: number; // drag-crisis centre
  reWidth: number; // drag-crisis width
  clMax: number; // lift saturation
  s0: number; // lift spin-ratio scale
  clSub: number; // lift factor below the crisis
  spinDecayPerS: number; // exponential spin decay
};

export const AERO_V2: AeroParams = {
  cd0: 0.188,
  cdS: 0.143,
  cdRe: 0.0775,
  cdSub: 0.5,
  reCrit: 5.5e4,
  reWidth: 5e3,
  clMax: 0.32,
  s0: 0.134,
  clSub: 0.5,
  spinDecayPerS: 0.02,
};

export const reynolds = (speedMps: number, rho = AIR_RHO) => (rho * speedMps * BALL_D) / AIR_MU;

export type Coeffs = { cd: number; cl: number };

/** Drag and lift coefficients at spin ratio `s` and Reynolds number `re`. */
export function aero(s: number, re: number, p: AeroParams = AERO_V2): Coeffs {
  const sub = 1 / (1 + Math.exp((re - p.reCrit) / p.reWidth)); // 1 below the crisis, 0 above
  const sup = p.cd0 + p.cdS * s + p.cdRe * Math.min(2, 1e5 / Math.max(re, 1));
  const cd = sub * p.cdSub + (1 - sub) * sup;
  const cl = s <= 0 ? 0 : p.clMax * (1 - Math.exp(-s / p.s0)) * (1 - (1 - p.clSub) * sub);
  return { cd, cl };
}
