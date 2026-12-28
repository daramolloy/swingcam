// Golf ball flight: 4th-order Runge-Kutta, dt 0.01 s, gravity + quadratic drag + Magnus lift,
// with exponential spin decay. Stops when the ball comes back to the ground (y <= 0), with the
// landing point interpolated inside the last step.
//
// Coordinates: x down the target line, y up, z to the right of the target line (metres).
// spinAxisDeg tilts the backspin axis: + curves the ball right (fade/slice for a right-hander).
// Aerodynamic coefficients are functions of spin ratio and Reynolds number (src/core/aero.ts),
// tuned so TrackMan tour launch numbers carry to their published carry and max height.
import { aero, AERO_V2, AIR_MU, BALL_D, type AeroParams } from './aero.ts';

export const G = 9.80665;
export const MPH = 0.44704;
export const YD = 0.9144;

export const BALL = { massKg: 0.04593, radiusM: 0.021335 };
export const AIR = { rho: 1.204 };

export type Launch = { ballSpeedMps: number; vlaDeg: number; hlaDeg: number; spinRpm: number; spinAxisDeg: number };
export type FlightPoint = { t: number; x: number; y: number; z: number };
/** landing: velocity (m/s, flight coordinates) and backspin left (rpm) when the ball comes down, for the roll-out */
export type Landing = { vx: number; vy: number; vz: number; spinRpm: number };
export type Flight = { points: FlightPoint[]; carryM: number; offlineM: number; apexM: number; flightS: number; landingAngleDeg: number; landing: Landing };
export type FlightOptions = { dt?: number; drag?: boolean; magnus?: boolean; rho?: number; maxS?: number; aero?: AeroParams };

const D2R = Math.PI / 180;

type V3 = { x: number; y: number; z: number };
export type Forces = { gravity: V3; drag: V3; magnus: V3; spinRpm: number };

/** Accelerations (m/s^2) on the ball at flight time t with velocity v, split by force: for the
 *  Pipeline view's force arrows. The same formulas as simulate(). */
export function forcesAt(l: Launch, t: number, v: V3, o: FlightOptions = {}): Forces {
  const drag = o.drag ?? true, magnus = o.magnus ?? true, rho = o.rho ?? AIR.rho, ap = o.aero ?? AERO_V2;
  const r = BALL.radiusM, A = Math.PI * r * r, k = (0.5 * rho * A) / BALL.massKg;
  const hla = l.hlaDeg * D2R, ax = l.spinAxisDeg * D2R;
  const right = { x: -Math.sin(hla), y: 0, z: Math.cos(hla) };
  const wHat = { x: Math.cos(ax) * right.x, y: -Math.sin(ax), z: Math.cos(ax) * right.z };
  const w = ((l.spinRpm * 2 * Math.PI) / 60) * Math.exp(-ap.spinDecayPerS * t);
  const sp = Math.hypot(v.x, v.y, v.z) || 1e-9;
  const S = (r * w) / sp;
  const co = aero(magnus ? S : 0, (rho * sp * BALL_D) / AIR_MU, ap);
  const cd = co.cd;
  const dragA = drag ? { x: -k * cd * sp * v.x, y: -k * cd * sp * v.y, z: -k * cd * sp * v.z } : { x: 0, y: 0, z: 0 };
  let mag = { x: 0, y: 0, z: 0 };
  if (magnus && w > 0) {
    const cl = co.cl;
    mag = {
      x: k * cl * sp * (wHat.y * v.z - wHat.z * v.y),
      y: k * cl * sp * (wHat.z * v.x - wHat.x * v.z),
      z: k * cl * sp * (wHat.x * v.y - wHat.y * v.x),
    };
  }
  return { gravity: { x: 0, y: -G, z: 0 }, drag: dragA, magnus: mag, spinRpm: (w * 60) / (2 * Math.PI) };
}

export function simulate(l: Launch, o: FlightOptions = {}): Flight {
  const dt = o.dt ?? 0.01;
  const drag = o.drag ?? true;
  const magnus = o.magnus ?? true;
  const rho = o.rho ?? AIR.rho;
  const ap = o.aero ?? AERO_V2;
  const r = BALL.radiusM;
  const A = Math.PI * r * r;
  const k = (0.5 * rho * A) / BALL.massKg;
  const v0 = l.ballSpeedMps;
  const vla = l.vlaDeg * D2R, hla = l.hlaDeg * D2R, ax = l.spinAxisDeg * D2R;
  // spin axis: backspin about the launch "right" vector, tilted towards up/down by the axis angle
  const right = { x: -Math.sin(hla), y: 0, z: Math.cos(hla) };
  const wHat = { x: Math.cos(ax) * right.x, y: -Math.sin(ax), z: Math.cos(ax) * right.z };
  const omega0 = (l.spinRpm * 2 * Math.PI) / 60;

  // state: x y z vx vy vz
  let s = [0, 0, 0, v0 * Math.cos(vla) * Math.cos(hla), v0 * Math.sin(vla), v0 * Math.cos(vla) * Math.sin(hla)];
  let t = 0;

  const deriv = (st: number[], tt: number): number[] => {
    const [, , , vx, vy, vz] = st;
    const v = Math.hypot(vx, vy, vz) || 1e-9;
    let axx = 0, ayy = -G, azz = 0;
    const w = omega0 * Math.exp(-ap.spinDecayPerS * tt);
    const S = (r * w) / v;
    const co = aero(magnus ? S : 0, (rho * v * BALL_D) / AIR_MU, ap);
    if (drag) {
      const cd = co.cd;
      axx -= k * cd * v * vx;
      ayy -= k * cd * v * vy;
      azz -= k * cd * v * vz;
    }
    if (magnus && w > 0) {
      const cl = co.cl;
      // lift along wHat x v
      const cx = wHat.y * vz - wHat.z * vy;
      const cy = wHat.z * vx - wHat.x * vz;
      const cz = wHat.x * vy - wHat.y * vx;
      axx += k * cl * v * cx;
      ayy += k * cl * v * cy;
      azz += k * cl * v * cz;
    }
    return [vx, vy, vz, axx, ayy, azz];
  };

  const points: FlightPoint[] = [{ t: 0, x: 0, y: 0, z: 0 }];
  let apex = 0;
  const maxS = o.maxS ?? 30;
  while (t < maxS) {
    const k1 = deriv(s, t);
    const k2 = deriv(s.map((v, i) => v + (dt / 2) * k1[i]), t + dt / 2);
    const k3 = deriv(s.map((v, i) => v + (dt / 2) * k2[i]), t + dt / 2);
    const k4 = deriv(s.map((v, i) => v + dt * k3[i]), t + dt);
    const n = s.map((v, i) => v + (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
    if (n[1] <= 0 && t > 0) {
      // landing inside this step: cubic Hermite on y to find the crossing, then linear for x/z
      const y0 = s[1], y1 = n[1], vy0 = s[4], vy1 = n[4];
      let a = 0, b = 1;
      const yAt = (u: number) => {
        const h00 = 2 * u ** 3 - 3 * u ** 2 + 1, h10 = u ** 3 - 2 * u ** 2 + u, h01 = -2 * u ** 3 + 3 * u ** 2, h11 = u ** 3 - u ** 2;
        return h00 * y0 + h10 * dt * vy0 + h01 * y1 + h11 * dt * vy1;
      };
      for (let it = 0; it < 50; it++) {
        const m = (a + b) / 2;
        if (yAt(m) > 0) a = m;
        else b = m;
      }
      const u = (a + b) / 2;
      const lerp = (i: number) => s[i] + (n[i] - s[i]) * u;
      const vx = lerp(3), vy = lerp(4), vz = lerp(5);
      t += u * dt;
      points.push({ t, x: lerp(0), y: 0, z: lerp(2) });
      return {
        points,
        carryM: lerp(0),
        offlineM: lerp(2),
        apexM: apex,
        flightS: t,
        landingAngleDeg: (Math.atan2(-vy, Math.hypot(vx, vz)) * 180) / Math.PI,
        landing: { vx, vy, vz, spinRpm: l.spinRpm * Math.exp(-ap.spinDecayPerS * t) },
      };
    }
    s = n;
    t += dt;
    apex = Math.max(apex, s[1]);
    points.push({ t, x: s[0], y: s[1], z: s[2] });
  }
  const last = points[points.length - 1];
  return { points, carryM: last.x, offlineM: last.z, apexM: apex, flightS: t, landingAngleDeg: 0, landing: { vx: s[3], vy: s[4], vz: s[5], spinRpm: 0 } };
}
