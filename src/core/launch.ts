// Launch estimator: clubhead speed (estimated) + club table + divot -> ball launch.
// Every output here is an estimate: there is no ball. The model works in deltas from the club's
// TrackMan PGA Tour reference strike (club speed, attack, launch, spin), so a reference strike at
// tour speed reproduces the tour launch exactly:
//   attack angle   from the low point: the club travels on an arc of radius R (club + arm,
//                  about club length + 0.6 m); a low point L cm past the reference low point
//                  steepens the attack by atan(L / R). LP_REF_CM is the reference strike's
//                  low point in this app's mat convention (divot centre vs the ball line).
//   dynamic loft   reference dynamic loft from the tour launch (launch ~ kL * DL + (1-kL) * AoA,
//                  kL 0.85 woods, 0.8 irons), then SHAFT_LEAN of every degree of extra attack
//                  comes off the loft (a steeper strike has more forward shaft lean).
//   spin loft      dynamic loft - attack; spin scales with ball speed and sin(spin loft).
//   ball speed     club speed x smash, smash a little lower with more spin loft; fat and thin
//                  strikes cut it (grass between face and ball; contact low on the face).
//   start line     0.75 face + 0.25 path for irons, 0.85 / 0.15 for woods (TrackMan rule).
//   spin axis      D-plane tilt atan(tan(face - path) / tan(spin loft)): + curves right.
// Angles in the divot result are in the golfer's frame (+ = away from the golfer); world
// angles are + to the right, so a left-hander's are mirrored.
import type { Club } from './clubs.ts';
import { MPH, type Launch } from './rk4.ts';

export type StrikeInput = { found: boolean; lowPointCm?: number; pathDeg?: number; faceDeg?: number } | null;
export type Strike = 'pure' | 'fat' | 'thin' | 'swept' | 'unknown';
export type Shape = 'straight' | 'draw' | 'fade' | 'hook' | 'slice';

export type LaunchEstimate = {
  launch: Launch;
  strike: Strike;
  shape: Shape;
  smash: number;
  clubSpeedMps: number;
  attackDeg: number;
  dynamicLoftDeg: number;
  spinLoftDeg: number;
  /** face and path used, golfer frame */
  faceDeg: number;
  pathDeg: number;
};

const D2R = Math.PI / 180;
export const LP_REF_CM = 3;
const SHAFT_LEAN = 0.5;
const FAT_START_CM = -1.5;

export const arcRadiusCm = (club: Club) => club.lengthM * 100 + 60;
const launchK = (club: Club) => (club.wood ? 0.85 : 0.8);

/** Reference (tour) dynamic loft and spin loft of a club. */
export function referenceLofts(club: Club) {
  const kL = launchK(club);
  const dl = (club.launchDeg - (1 - kL) * club.attackDeg) / kL;
  return { dynamicLoftDeg: dl, spinLoftDeg: dl - club.attackDeg };
}

export function attackFromLowPoint(club: Club, lowPointCm: number) {
  return club.attackDeg - Math.atan((lowPointCm - LP_REF_CM) / arcRadiusCm(club)) / D2R;
}

export function estimateLaunch(club: Club, clubSpeedMps: number, divot: StrikeInput, handedness: 'right' | 'left'): LaunchEstimate {
  const ref = referenceLofts(club);
  const kL = launchK(club);
  let strike: Strike = 'unknown';
  let attack = club.attackDeg;
  let smashK = 1, spinK = 1, vlaAdd = 0;
  if (divot && divot.found && divot.lowPointCm !== undefined) {
    const lp = divot.lowPointCm;
    attack = attackFromLowPoint(club, lp);
    if (lp < FAT_START_CM) {
      strike = 'fat';
      const f = Math.min(1, (FAT_START_CM - lp) / 6);
      smashK *= 1 - 0.3 * f;
      spinK *= 1 - 0.35 * f;
      vlaAdd += 1.5 * f;
    } else strike = 'pure';
  } else if (divot && !divot.found) {
    if (club.wood) strike = 'swept';
    else {
      strike = 'thin';
      smashK *= 0.9;
      spinK *= 0.7;
      vlaAdd -= 4;
    }
  }
  const dAttack = attack - club.attackDeg;
  const dl = ref.dynamicLoftDeg + SHAFT_LEAN * dAttack;
  const spinLoft = Math.max(4, dl - attack);
  const vla = Math.max(3, kL * dl + (1 - kL) * attack + vlaAdd);
  const smash = club.smash * smashK * (Math.cos(spinLoft * D2R) / Math.cos(ref.spinLoftDeg * D2R));
  const ballSpeed = clubSpeedMps * smash;
  const tourBall = club.tourClubMph * club.smash * MPH;
  const spin = club.spinRpm * spinK * (ballSpeed / tourBall) * (Math.sin(spinLoft * D2R) / Math.sin(ref.spinLoftDeg * D2R));

  const path = divot?.found ? divot.pathDeg ?? 0 : 0;
  const face = divot?.found ? divot.faceDeg ?? path : path;
  const tiltG = Math.atan(Math.tan((face - path) * D2R) / Math.tan(spinLoft * D2R)) / D2R;
  const kf = club.wood ? 0.85 : 0.75;
  const hlaG = kf * face + (1 - kf) * path;
  const side = handedness === 'right' ? 1 : -1;
  const tilt = Math.max(-45, Math.min(45, tiltG));
  const launch: Launch = { ballSpeedMps: ballSpeed, vlaDeg: vla, hlaDeg: side * hlaG, spinRpm: spin, spinAxisDeg: side * tilt };
  const fp = face - path;
  const shape: Shape = Math.abs(fp) < 1 ? 'straight' : fp > 0 ? (fp > 5 ? 'slice' : 'fade') : fp < -5 ? 'hook' : 'draw';
  return { launch, strike, shape, smash, clubSpeedMps, attackDeg: attack, dynamicLoftDeg: dl, spinLoftDeg: spinLoft, faceDeg: face, pathDeg: path };
}
