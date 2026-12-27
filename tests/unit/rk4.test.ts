// RK4 ball flight: gravity, quadratic drag, Magnus lift.
// Reference: TrackMan PGA Tour averages (ball speed, launch, spin -> carry).
import { describe, expect, it } from 'vitest';
import { G, MPH, simulate, YD, type Launch } from '../../src/core/rk4.ts';

const tour: { club: string; launch: Launch; carryYd: number }[] = [
  { club: '7-iron', launch: { ballSpeedMps: 120 * MPH, vlaDeg: 16.3, hlaDeg: 0, spinRpm: 7097, spinAxisDeg: 0 }, carryYd: 172 },
  { club: 'driver', launch: { ballSpeedMps: 167 * MPH, vlaDeg: 10.9, hlaDeg: 0, spinRpm: 2686, spinAxisDeg: 0 }, carryYd: 275 },
];
const more: { club: string; launch: Launch; carryYd: number }[] = [
  { club: 'PW', launch: { ballSpeedMps: 102 * MPH, vlaDeg: 24.2, hlaDeg: 0, spinRpm: 9304, spinAxisDeg: 0 }, carryYd: 136 },
  { club: '5-iron', launch: { ballSpeedMps: 132 * MPH, vlaDeg: 12.1, hlaDeg: 0, spinRpm: 5361, spinAxisDeg: 0 }, carryYd: 194 },
  { club: '3-wood', launch: { ballSpeedMps: 158 * MPH, vlaDeg: 9.2, hlaDeg: 0, spinRpm: 3655, spinAxisDeg: 0 }, carryYd: 243 },
];

describe('RK4 ball flight', () => {
  for (const c of tour) {
    it(`${c.club}: carry within 10 % of the published ${c.carryYd} yd`, () => {
      const f = simulate(c.launch);
      const yd = f.carryM / YD;
      console.log(`${c.club}: carry ${yd.toFixed(1)} yd (published ${c.carryYd}), apex ${(f.apexM / YD).toFixed(1)} yd, ${f.flightS.toFixed(2)} s, landing ${f.landingAngleDeg.toFixed(1)} deg`);
      expect(Math.abs(yd - c.carryYd) / c.carryYd).toBeLessThan(0.1);
    });
  }

  it('other clubs land within 12 % of published carries too', () => {
    for (const c of more) {
      const yd = simulate(c.launch).carryM / YD;
      console.log(`${c.club}: carry ${yd.toFixed(1)} yd (published ${c.carryYd})`);
      expect(Math.abs(yd - c.carryYd) / c.carryYd).toBeLessThan(0.12);
    }
  });

  it('without drag or spin matches the analytic parabola within 1 %', () => {
    for (const [v, deg] of [[40, 30], [60, 15], [25, 55]] as const) {
      const th = (deg * Math.PI) / 180;
      const f = simulate({ ballSpeedMps: v, vlaDeg: deg, hlaDeg: 0, spinRpm: 0, spinAxisDeg: 0 }, { drag: false, magnus: false });
      const range = (v * v * Math.sin(2 * th)) / G;
      const apex = (v * v * Math.sin(th) ** 2) / (2 * G);
      const time = (2 * v * Math.sin(th)) / G;
      expect(Math.abs(f.carryM - range) / range).toBeLessThan(0.01);
      expect(Math.abs(f.apexM - apex) / apex).toBeLessThan(0.01);
      expect(Math.abs(f.flightS - time) / time).toBeLessThan(0.01);
      expect(Math.abs(f.offlineM)).toBeLessThan(1e-9);
    }
  });

  it('drag shortens the flight and backspin lifts it', () => {
    const l: Launch = { ballSpeedMps: 60, vlaDeg: 14, hlaDeg: 0, spinRpm: 3000, spinAxisDeg: 0 };
    const vac = simulate({ ...l, spinRpm: 0 }, { drag: false, magnus: false });
    const dragOnly = simulate({ ...l, spinRpm: 0 }, { magnus: false });
    const full = simulate(l);
    expect(dragOnly.carryM).toBeLessThan(vac.carryM);
    expect(full.apexM).toBeGreaterThan(dragOnly.apexM);
  });

  it('a tilted spin axis curves the ball: + right (fade/slice), - left (draw/hook)', () => {
    const base: Launch = { ballSpeedMps: 120 * MPH, vlaDeg: 16.3, hlaDeg: 0, spinRpm: 7000, spinAxisDeg: 0 };
    expect(simulate({ ...base, spinAxisDeg: 15 }).offlineM).toBeGreaterThan(5);
    expect(simulate({ ...base, spinAxisDeg: -15 }).offlineM).toBeLessThan(-5);
    expect(Math.abs(simulate(base).offlineM)).toBeLessThan(0.01);
    // start line follows the horizontal launch angle
    expect(simulate({ ...base, hlaDeg: 3 }).offlineM).toBeGreaterThan(5);
  });

  it('returns the flight path for drawing, starting at the origin and ending on the ground', () => {
    const f = simulate(tour[0].launch);
    expect(f.points[0]).toMatchObject({ x: 0, y: 0, z: 0 });
    const last = f.points[f.points.length - 1];
    expect(Math.abs(last.y)).toBeLessThan(1e-6);
    expect(last.x).toBeCloseTo(f.carryM, 6);
  });
});
