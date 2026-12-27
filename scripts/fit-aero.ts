// Tunes the aero coefficients (src/core/aero.ts) against the TrackMan PGA Tour averages:
// carry and max height (and land angle, lightly weighted). Random-restart coordinate search.
// Run: node scripts/fit-aero.ts   (prints the best parameter set and the per-club fit)
import { AERO_V2, type AeroParams } from '../src/core/aero.ts';
import { MPH, simulate, YD } from '../src/core/rk4.ts';

const TOUR = [
  // club, ball mph, launch, spin, apex yd, land deg, carry yd
  ['DR', 167, 10.9, 2686, 32, 38, 275],
  ['3W', 158, 9.2, 3655, 30, 43, 243],
  ['HY', 146, 10.2, 4437, 29, 47, 225],
  ['5i', 132, 12.1, 5361, 31, 49, 194],
  ['6i', 127, 14.1, 6231, 30, 50, 183],
  ['7i', 120, 16.3, 7097, 32, 50, 172],
  ['8i', 115, 18.1, 7998, 31, 50, 160],
  ['9i', 109, 20.4, 8647, 30, 51, 148],
  ['PW', 102, 24.2, 9304, 29, 52, 136],
] as const;

const run = (p: AeroParams) =>
  TOUR.map(([id, v, la, sp, apex, land, carry]) => {
    const f = simulate({ ballSpeedMps: v * MPH, vlaDeg: la, hlaDeg: 0, spinRpm: sp, spinAxisDeg: 0 }, { aero: p, dt: 0.02 });
    return { id, c: f.carryM / YD / carry - 1, a: f.apexM / YD / apex - 1, l: (f.landingAngleDeg - land) / 50 };
  });
const cost = (p: AeroParams) => run(p).reduce((s, r) => s + r.c ** 2 + r.a ** 2 + 0.5 * r.l ** 2 + 4 * Math.max(0, Math.abs(r.l) - 0.09) ** 2 + 4 * Math.max(0, Math.abs(r.c) - 0.05) ** 2 + 4 * Math.max(0, Math.abs(r.a) - 0.05) ** 2, 0);

const keys: (keyof AeroParams)[] = ['cd0', 'cdS', 'cdRe', 'clMax', 's0', 'spinDecayPerS'];
const bounds: Partial<Record<keyof AeroParams, [number, number]>> = { cd0: [0.12, 0.26], cdS: [0.05, 0.4], cdRe: [0, 0.15], clMax: [0.15, 0.45], s0: [0.05, 0.3], spinDecayPerS: [0.02, 0.08] };
let best = { ...AERO_V2 };
let bestC = cost(best);
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
for (let restart = 0; restart < 4; restart++) {
  let p = restart === 0 ? { ...best } : { ...best };
  if (restart > 0) for (const k of keys) { const [lo, hi] = bounds[k]!; p[k] = lo + rnd() * (hi - lo); }
  let c = cost(p);
  for (let step = 0.2; step > 0.01; step *= 0.6) {
    let improved = true;
    while (improved) {
      improved = false;
      for (const k of keys) {
        for (const dir of [1, -1]) {
          const [lo, hi] = bounds[k]!;
          const q = { ...p, [k]: Math.min(hi, Math.max(lo, p[k] * (1 + dir * step))) };
          const cq = cost(q);
          if (cq < c) { p = q; c = cq; improved = true; }
        }
      }
    }
  }
  if (c < bestC) { best = p; bestC = c; }
}
console.log('cost', bestC.toFixed(5));
console.log(JSON.stringify(Object.fromEntries(Object.entries(best).map(([k, v]) => [k, +(+v).toPrecision(3)]))));
for (const r of run(best)) console.log(r.id, `carry ${(100 * r.c).toFixed(1)}%  apex ${(100 * r.a).toFixed(1)}%  land ${(50 * r.l).toFixed(1)} deg`);
