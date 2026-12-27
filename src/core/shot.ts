// One shot from its estimates: club speed (clubhead track or wrist fallback, times the per-club
// calibration) -> launch -> RK4 flight -> roll-out. Pure, so it is unit-tested and replayable.
import type { Club } from './clubs.ts';
import { estimateLaunch, type LaunchEstimate, type StrikeInput } from './launch.ts';
import { rollOut, type RollOut, type Surface } from './rollout.ts';
import { simulate, type Flight } from './rk4.ts';

export type SpeedSource = 'clubhead' | 'wrist' | 'default';
export type ShotModel = { club: Club; speedSource: SpeedSource; rawSpeedMps: number; calibration: number; launch: LaunchEstimate; flight: Flight; roll: RollOut };

export function modelShot(club: Club, rawSpeedMps: number, speedSource: SpeedSource, calibration: number, divot: StrikeInput, handedness: 'right' | 'left', surface: Surface = 'normal'): ShotModel {
  const launch = estimateLaunch(club, rawSpeedMps * calibration, divot, handedness);
  const flight = simulate(launch.launch);
  return { club, speedSource, rawSpeedMps, calibration, launch, flight, roll: rollOut(flight, launch.launch, surface) };
}

/** Calibration multiplier on the speed estimate that makes this shot carry `carryM`. */
export function solveCalibration(club: Club, rawSpeedMps: number, divot: StrikeInput, handedness: 'right' | 'left', carryM: number): number {
  const carry = (k: number) => simulate(estimateLaunch(club, rawSpeedMps * k, divot, handedness).launch).carryM;
  let lo = 0.2, hi = 5;
  if (carry(lo) > carryM) return lo;
  if (carry(hi) < carryM) return hi;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (carry(m) < carryM) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}
