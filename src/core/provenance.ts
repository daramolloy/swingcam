// Honest numbers: every number on the shot screen carries where it comes from and how sure we are.
//   measured   read straight off the camera or the mat (low point, path)
//   estimated  derived from measurements with a model in between (club speed, face, attack)
//   modelled   computed from the estimates by the launch model and the flight physics
// Confidence is 0..1, a plain heuristic: the speed source and whether the mat saw a mark set it,
// and modelled numbers are never surer than what feeds them. Ticket A renders these as badges and
// a per-shot confidence bar; the data lives here so it is unit-tested.
import type { StrikeInput } from './launch.ts';
import type { ShotModel } from './shot.ts';
import { MPH } from './rk4.ts';

export type Source = 'measured' | 'estimated' | 'modelled';
export type Labelled = { value: number | null; unit: string; source: Source; confidence: number; note: string };
export type ReadoutKey =
  | 'clubSpeed' | 'ballSpeed' | 'smash' | 'attack' | 'dynamicLoft' | 'spinLoft' | 'launch' | 'startLine' | 'spin' | 'spinAxis'
  | 'face' | 'path' | 'lowPoint' | 'carry' | 'apex' | 'landAngle' | 'roll' | 'total' | 'offline' | 'flightTime';
export type Readout = Record<ReadoutKey, Labelled>;

const SPEED_CONF = { clubhead: 0.7, wrist: 0.4, default: 0.1 } as const;
const SPEED_NOTE = { clubhead: 'clubhead tracked across the mat', wrist: 'from wrist speed and height', default: 'no speed seen: club default' } as const;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const L = (value: number | null, unit: string, source: Source, confidence: number, note: string): Labelled => ({ value, unit, source, confidence: value === null ? 0 : clamp01(confidence), note });

export function shotReadout(m: ShotModel, divot: StrikeInput): Readout {
  const mat = !!divot && divot.found && divot.lowPointCm !== undefined;
  const sawFace = mat && divot!.faceDeg !== undefined;
  // a user calibration of this club makes the speed (and so the distance) surer
  const speedC = clamp01(SPEED_CONF[m.speedSource] + (m.calibration !== 1 ? 0.15 : 0));
  const lowC = mat ? 0.7 : 0, pathC = mat && divot!.pathDeg !== undefined ? 0.6 : 0, faceC = sawFace ? 0.35 : 0;
  const attackC = mat ? 0.5 * lowC + 0.1 : 0.15;
  const strikeC = mat ? 0.8 : divot && !divot.found ? 0.5 : 0.3; // did we see how it was struck?
  const lnch = m.launch, l = lnch.launch, f = m.flight;
  const vertC = Math.min(speedC + 0.2, 0.35 + 0.5 * attackC) * strikeC + 0.1;
  const carryC = speedC * (0.55 + 0.45 * strikeC);
  const sideC = Math.min(faceC, pathC) * 0.9;
  const shapeNote = sawFace ? 'face and path from the divot' : 'no face reading: straight assumed';
  return {
    clubSpeed: L(lnch.clubSpeedMps / MPH, 'mph', 'estimated', speedC, SPEED_NOTE[m.speedSource] + (m.calibration !== 1 ? ', per-club calibration' : '')),
    ballSpeed: L(l.ballSpeedMps / MPH, 'mph', 'modelled', speedC * 0.9 * (0.7 + 0.3 * strikeC), `club speed x smash ${lnch.smash.toFixed(2)} (${lnch.strike})`),
    smash: L(lnch.smash, '', 'modelled', 0.3 + 0.5 * strikeC, 'club table, cut for fat and thin'),
    attack: L(lnch.attackDeg, 'deg', 'estimated', attackC, mat ? 'from the low point and the swing arc' : 'club reference (no mat mark)'),
    dynamicLoft: L(lnch.dynamicLoftDeg, 'deg', 'modelled', attackC * 0.8, 'club reference loft, shaft lean from attack'),
    spinLoft: L(lnch.spinLoftDeg, 'deg', 'modelled', attackC * 0.8, 'dynamic loft - attack'),
    launch: L(l.vlaDeg, 'deg', 'modelled', vertC, 'from dynamic loft and attack'),
    startLine: L(l.hlaDeg, 'deg', 'modelled', sideC, 'mostly the face, some path'),
    spin: L(l.spinRpm, 'rpm', 'modelled', vertC * 0.85, 'from ball speed and spin loft'),
    spinAxis: L(l.spinAxisDeg, 'deg', 'modelled', sideC * 0.8, `D-plane, ${shapeNote}`),
    face: L(sawFace ? lnch.faceDeg : null, 'deg', 'estimated', faceC, 'from the divot entry edge; not radar-grade'),
    path: L(mat && divot!.pathDeg !== undefined ? lnch.pathDeg : null, 'deg', 'measured', pathC, 'divot direction on the mat'),
    lowPoint: L(mat ? divot!.lowPointCm! : null, 'cm', 'measured', lowC, '+ = past the ball line'),
    carry: L(f.carryM, 'm', 'modelled', carryC, 'RK4 flight with spin- and Reynolds-dependent drag and lift'),
    apex: L(f.apexM, 'm', 'modelled', carryC * 0.9, 'highest point of the flight'),
    landAngle: L(f.landingAngleDeg, 'deg', 'modelled', carryC * 0.8, 'descent angle at landing'),
    roll: L(m.roll.rollM, 'm', 'modelled', carryC * 0.5, `bounce and roll on a ${m.roll.surface} fairway`),
    total: L(m.roll.totalM, 'm', 'modelled', carryC * 0.8, 'carry + roll'),
    offline: L(f.offlineM, 'm', 'modelled', Math.min(carryC, sideC + 0.2), `+ = right, ${shapeNote}`),
    flightTime: L(f.flightS, 's', 'modelled', carryC, 'time in the air'),
  };
}

/** One number for the per-shot confidence bar: what the distance and direction rest on. */
export function shotConfidence(r: Readout): number {
  return clamp01(0.6 * r.carry.confidence + 0.4 * r.offline.confidence);
}
