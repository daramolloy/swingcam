// Launch estimator: clubhead speed (estimated) + club table + divot -> ball launch.
// Every output here is an estimate: there is no ball. The rules are the usual simple ones:
//   ball speed = club speed x smash, cut for fat and thin strikes
//   vertical launch = the club's typical launch, adjusted for strike quality
//   horizontal launch = 0.75 face + 0.25 path (start line mostly follows the face)
//   spin axis tilt = atan(tan(face - path) / tan(spin loft)) (D-plane): + curves right
// Angles in the divot result are in the golfer's frame (+ = away from the golfer); world
// angles are + to the right, so a left-hander's are mirrored.
import type { Club } from './clubs.ts';
import { MPH, type Launch } from './rk4.ts';

export type StrikeInput = { found: boolean; lowPointCm?: number; pathDeg?: number; faceDeg?: number } | null;
export type Strike = 'pure' | 'fat' | 'thin' | 'swept' | 'unknown';
export type Shape = 'straight' | 'draw' | 'fade' | 'hook' | 'slice';

export type LaunchEstimate = { launch: Launch; strike: Strike; shape: Shape; smash: number; clubSpeedMps: number };

const D2R = Math.PI / 180;

export function estimateLaunch(club: Club, clubSpeedMps: number, divot: StrikeInput, handedness: 'right' | 'left'): LaunchEstimate {
  let strike: Strike = 'unknown';
  let smash = club.smash, vla = club.launchDeg, spinK = 1;
  if (divot && divot.found && divot.lowPointCm !== undefined) {
    const lp = divot.lowPointCm;
    if (lp < -1.5) {
      strike = 'fat';
      const f = Math.min(1, (-lp - 1.5) / 6);
      smash *= 1 - 0.25 * f;
      spinK *= 1 - 0.2 * f;
      vla += 1.5 * f;
    } else strike = 'pure';
  } else if (divot && !divot.found) {
    if (club.wood) strike = 'swept';
    else {
      strike = 'thin';
      smash *= 0.92;
      vla = Math.max(3, vla - 4);
      spinK *= 0.7;
    }
  }
  const path = divot?.found ? divot.pathDeg ?? 0 : 0;
  const face = divot?.found ? divot.faceDeg ?? path : path;
  const ballSpeed = clubSpeedMps * smash;
  // spin scales with ball speed against the tour reference
  const tourBall = club.tourClubMph * club.smash * MPH;
  const spin = club.spinRpm * spinK * (ballSpeed / tourBall);
  const spinLoft = Math.max(6, club.launchDeg + 4);
  const tiltG = Math.atan(Math.tan((face - path) * D2R) / Math.tan(spinLoft * D2R)) / D2R;
  const hlaG = 0.75 * face + 0.25 * path;
  const side = handedness === 'right' ? 1 : -1;
  const tilt = Math.max(-45, Math.min(45, tiltG));
  const launch: Launch = { ballSpeedMps: ballSpeed, vlaDeg: vla, hlaDeg: side * hlaG, spinRpm: spin, spinAxisDeg: side * tilt };
  const fp = face - path;
  const shape: Shape = Math.abs(fp) < 1 ? 'straight' : fp > 0 ? (fp > 5 ? 'slice' : 'fade') : fp < -5 ? 'hook' : 'draw';
  return { launch, strike, shape, smash, clubSpeedMps };
}
