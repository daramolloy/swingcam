// v2 physics (ticket C): launch model, spin- and Reynolds-dependent aerodynamics, roll-out and
// per-number provenance. Reference: TrackMan PGA Tour averages (club speed, attack angle, ball
// speed, launch, spin, max height, land angle, carry), copied here so the test does not depend on
// the app's own club table.
import { describe, expect, it } from 'vitest';
import { aero, reynolds } from '../../src/core/aero.ts';
import { clubById } from '../../src/core/clubs.ts';
import { estimateLaunch } from '../../src/core/launch.ts';
import { shotReadout } from '../../src/core/provenance.ts';
import { rollOut } from '../../src/core/rollout.ts';
import { MPH, simulate, YD, type Launch } from '../../src/core/rk4.ts';
import { modelShot } from '../../src/core/shot.ts';

type Ref = { id: 'PW' | '7i' | '5i' | '3W' | 'DR'; clubMph: number; attackDeg: number; ballMph: number; launchDeg: number; spinRpm: number; apexYd: number; landDeg: number; carryYd: number };
const PGA: Ref[] = [
  { id: 'PW', clubMph: 83, attackDeg: -5.0, ballMph: 102, launchDeg: 24.2, spinRpm: 9304, apexYd: 29, landDeg: 52, carryYd: 136 },
  { id: '7i', clubMph: 90, attackDeg: -4.3, ballMph: 120, launchDeg: 16.3, spinRpm: 7097, apexYd: 32, landDeg: 50, carryYd: 172 },
  { id: '5i', clubMph: 94, attackDeg: -3.7, ballMph: 132, launchDeg: 12.1, spinRpm: 5361, apexYd: 31, landDeg: 49, carryYd: 194 },
  { id: '3W', clubMph: 107, attackDeg: -2.9, ballMph: 158, launchDeg: 9.2, spinRpm: 3655, apexYd: 30, landDeg: 43, carryYd: 243 },
  { id: 'DR', clubMph: 113, attackDeg: -1.3, ballMph: 167, launchDeg: 10.9, spinRpm: 2686, apexYd: 32, landDeg: 38, carryYd: 275 },
];
const launchOf = (r: Ref): Launch => ({ ballSpeedMps: r.ballMph * MPH, vlaDeg: r.launchDeg, hlaDeg: 0, spinRpm: r.spinRpm, spinAxisDeg: 0 });
const within = (got: number, want: number, frac: number) => Math.abs(got - want) / want < frac;
// a centred strike: low point 3 cm past the ball line is the reference strike of the model
const pure = { found: true, lowPointCm: 3, pathDeg: 0, faceDeg: 0 };

describe('flight vs TrackMan PGA Tour averages', () => {
  for (const r of PGA) {
    it(`${r.id}: carry and apex within 8 %, land angle within 6 deg`, () => {
      const f = simulate(launchOf(r));
      const carry = f.carryM / YD, apex = f.apexM / YD;
      console.log(`${r.id}: carry ${carry.toFixed(1)}/${r.carryYd} yd, apex ${apex.toFixed(1)}/${r.apexYd} yd, land ${f.landingAngleDeg.toFixed(1)}/${r.landDeg} deg`);
      expect(within(carry, r.carryYd, 0.08)).toBe(true);
      expect(within(apex, r.apexYd, 0.08)).toBe(true);
      expect(Math.abs(f.landingAngleDeg - r.landDeg)).toBeLessThan(6);
    });
  }

  it('the launch model at tour club speed and a pure strike lands within 8 % of the tour carry and apex', () => {
    for (const r of PGA) {
      const c = clubById(r.id);
      const m = modelShot(c, r.clubMph * MPH, 'clubhead', 1, pure, 'right');
      expect(within(m.launch.launch.ballSpeedMps / MPH, r.ballMph, 0.03)).toBe(true);
      expect(within(m.flight.carryM / YD, r.carryYd, 0.08)).toBe(true);
      expect(within(m.flight.apexM / YD, r.apexYd, 0.08)).toBe(true);
    }
  });
});

describe('aerodynamic coefficients', () => {
  it('Reynolds number of a 75 m/s ball is about 2e5', () => {
    expect(reynolds(75)).toBeGreaterThan(1.9e5);
    expect(reynolds(75)).toBeLessThan(2.3e5);
  });

  it('drag and lift rise with spin ratio and stay in the published range', () => {
    const re = 1.5e5;
    const lo = aero(0.05, re), mid = aero(0.15, re), hi = aero(0.3, re);
    expect(mid.cd).toBeGreaterThan(lo.cd);
    expect(hi.cd).toBeGreaterThan(mid.cd);
    expect(mid.cl).toBeGreaterThan(lo.cl);
    expect(hi.cl).toBeGreaterThan(mid.cl);
    expect(aero(0, re).cl).toBe(0);
    for (const c of [lo, mid, hi]) {
      expect(c.cd).toBeGreaterThan(0.18);
      expect(c.cd).toBeLessThan(0.4);
      expect(c.cl).toBeLessThan(0.4);
    }
  });

  it('below the drag crisis (low Reynolds number) drag is much higher', () => {
    expect(aero(0.1, 3e4).cd).toBeGreaterThan(aero(0.1, 1.5e5).cd * 1.5);
    // the curve is continuous: no jump between neighbouring Reynolds numbers
    for (let re = 2e4; re < 2.5e5; re += 1e3) expect(Math.abs(aero(0.1, re + 1e3).cd - aero(0.1, re).cd)).toBeLessThan(0.02);
  });
});

describe('launch model', () => {
  it('attack angle comes from the low point: further ahead is steeper; the reference strike gives the tour attack', () => {
    const c = clubById('7i');
    const ref = estimateLaunch(c, 90 * MPH, pure, 'right');
    expect(ref.attackDeg).toBeCloseTo(-4.3, 1);
    const steep = estimateLaunch(c, 90 * MPH, { ...pure, lowPointCm: 10 }, 'right');
    const shallow = estimateLaunch(c, 90 * MPH, { ...pure, lowPointCm: 0 }, 'right');
    expect(steep.attackDeg).toBeLessThan(ref.attackDeg - 1.5);
    expect(shallow.attackDeg).toBeGreaterThan(ref.attackDeg + 0.5);
    // steeper: less dynamic loft (shaft lean), lower launch, more spin loft and spin
    expect(steep.dynamicLoftDeg).toBeLessThan(ref.dynamicLoftDeg);
    expect(steep.launch.vlaDeg).toBeLessThan(ref.launch.vlaDeg);
    expect(steep.spinLoftDeg).toBeGreaterThan(ref.spinLoftDeg);
    expect(steep.launch.spinRpm).toBeGreaterThan(ref.launch.spinRpm);
    expect(ref.spinLoftDeg).toBeCloseTo(ref.dynamicLoftDeg - ref.attackDeg, 6);
  });

  it('fat and thin strikes cost distance; fat costs more the further behind the ball', () => {
    const c = clubById('7i');
    const v = 85 * MPH;
    const carry = (d: Parameters<typeof estimateLaunch>[2]) => simulate(estimateLaunch(c, v, d, 'right').launch).carryM;
    const p = carry(pure);
    const fat3 = carry({ ...pure, lowPointCm: -3 });
    const fat7 = carry({ ...pure, lowPointCm: -7 });
    const thin = carry({ found: false });
    expect(fat3).toBeLessThan(p);
    expect(fat7).toBeLessThan(fat3);
    expect(fat7).toBeLessThan(p * 0.85);
    expect(thin).toBeLessThan(p * 0.97);
    expect(fat7).toBeGreaterThan(p * 0.4);
  });

  it('draw and fade curve a sensible amount, more with the driver, mirrored for left-handers', () => {
    const curve = (id: '7i' | 'DR', path: number, face: number, hand: 'right' | 'left' = 'right') => {
      const c = clubById(id);
      const l = estimateLaunch(c, c.tourClubMph * MPH, { ...pure, pathDeg: path, faceDeg: face }, hand);
      const f = simulate(l.launch);
      // curvature: where it lands relative to the start line
      const startLine = f.carryM * Math.tan((l.launch.hlaDeg * Math.PI) / 180);
      return { curveYd: (f.offlineM - startLine) / YD, shape: l.shape, f };
    };
    // 7 iron, path 3 deg right, face 0 (3 deg closed to path): a draw
    const d7 = curve('7i', 3, 0), f7 = curve('7i', -3, 0);
    expect(d7.shape).toBe('draw');
    expect(f7.shape).toBe('fade');
    expect(d7.curveYd).toBeLessThan(-4);
    expect(d7.curveYd).toBeGreaterThan(-20);
    expect(f7.curveYd).toBeGreaterThan(4);
    expect(f7.curveYd).toBeLessThan(20);
    expect(Math.abs(d7.curveYd + f7.curveYd)).toBeLessThan(1.5);
    const dd = curve('DR', 3, 0);
    expect(dd.curveYd).toBeLessThan(d7.curveYd); // more curve with less spin loft
    expect(dd.curveYd).toBeGreaterThan(-45);
    const lh = curve('7i', 3, 0, 'left');
    expect(lh.curveYd).toBeCloseTo(-d7.curveYd, 6);
    // a straight shot does not curve
    expect(Math.abs(curve('7i', 0, 0).curveYd)).toBeLessThan(0.01);
  });
});

describe('roll-out after landing', () => {
  const rollYd = (id: Ref['id'], surface?: 'firm' | 'normal' | 'soft') => {
    const r = PGA.find((x) => x.id === id)!;
    const f = simulate(launchOf(r));
    return rollOut(f, launchOf(r), surface).rollM / YD;
  };

  it('stays within typical bounds per club', () => {
    const bounds: Record<Ref['id'], [number, number]> = { DR: [10, 35], '3W': [6, 30], '5i': [2, 15], '7i': [1, 12], PW: [-3, 8] };
    for (const id of Object.keys(bounds) as Ref['id'][]) {
      const y = rollYd(id);
      console.log(`${id}: roll ${y.toFixed(1)} yd`);
      expect(y).toBeGreaterThan(bounds[id][0]);
      expect(y).toBeLessThan(bounds[id][1]);
    }
  });

  it('rolls further with shallower landings and on firmer ground; total = carry + roll', () => {
    expect(rollYd('DR')).toBeGreaterThan(rollYd('5i'));
    expect(rollYd('5i')).toBeGreaterThan(rollYd('PW'));
    expect(rollYd('DR', 'firm')).toBeGreaterThan(rollYd('DR'));
    expect(rollYd('DR', 'soft')).toBeLessThan(rollYd('DR'));
    const m = modelShot(clubById('DR'), 113 * MPH, 'clubhead', 1, pure, 'right');
    expect(m.roll.totalM).toBeCloseTo(m.flight.carryM + m.roll.rollM, 6);
    // the ball keeps rolling roughly along its landing direction
    expect(Number.isFinite(m.roll.restZ)).toBe(true);
  });
});

describe('provenance: every number says where it comes from', () => {
  it('labels measured, estimated and modelled numbers with a confidence', () => {
    const c = clubById('7i');
    const divot = { found: true, lowPointCm: 4, pathDeg: 1, faceDeg: 0 };
    const head = shotReadout(modelShot(c, 38, 'clubhead', 1, divot, 'right'), divot);
    const wrist = shotReadout(modelShot(c, 38, 'wrist', 1, divot, 'right'), divot);
    expect(head.clubSpeed.source).toBe('estimated');
    expect(head.lowPoint.source).toBe('measured');
    expect(head.path.source).toBe('measured');
    expect(head.face.source).toBe('estimated');
    expect(head.attack.source).toBe('estimated');
    for (const k of ['ballSpeed', 'launch', 'spin', 'spinAxis', 'carry', 'apex', 'roll', 'total', 'offline'] as const) expect(head[k].source).toBe('modelled');
    for (const v of Object.values(head)) {
      expect(v.confidence).toBeGreaterThanOrEqual(0);
      expect(v.confidence).toBeLessThanOrEqual(1);
      expect(typeof v.note).toBe('string');
    }
    expect(wrist.clubSpeed.confidence).toBeLessThan(head.clubSpeed.confidence);
    expect(wrist.carry.confidence).toBeLessThan(head.carry.confidence);
    expect(head.carry.value).toBeCloseTo(head.total.value! - head.roll.value!, 6);
  });

  it('without a divot the mat numbers are empty with zero confidence and the flight is less sure', () => {
    const c = clubById('7i');
    const none = shotReadout(modelShot(c, 38, 'clubhead', 1, null, 'right'), null);
    expect(none.lowPoint.value).toBeNull();
    expect(none.lowPoint.confidence).toBe(0);
    expect(none.path.value).toBeNull();
    const divot = { found: true, lowPointCm: 4, pathDeg: 1, faceDeg: 0 };
    const withMat = shotReadout(modelShot(c, 38, 'clubhead', 1, divot, 'right'), divot);
    expect(none.carry.confidence).toBeLessThan(withMat.carry.confidence);
  });
});

describe("force breakdown for the pipeline view", () => {
  it("forcesAt uses the same spin- and Reynolds-dependent coefficients as simulate", async () => {
    const { forcesAt, BALL } = await import("../../src/core/rk4.ts");
    const l = launchOf(PGA[4]);
    const v = { x: l.ballSpeedMps, y: 0, z: 0 };
    const f = forcesAt(l, 0, v);
    const w = (l.spinRpm * 2 * Math.PI) / 60;
    const c = aero((BALL.radiusM * w) / l.ballSpeedMps, reynolds(l.ballSpeedMps));
    const k = (0.5 * 1.204 * Math.PI * BALL.radiusM ** 2) / BALL.massKg;
    expect(-f.drag.x).toBeCloseTo(k * c.cd * l.ballSpeedMps ** 2, 6);
    expect(f.magnus.y).toBeCloseTo(k * c.cl * l.ballSpeedMps ** 2, 6);
  });
});
