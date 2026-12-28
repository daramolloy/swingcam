// Which clubhead speed a shot uses: the clubhead track if it gave a value, else the wrist
// estimate if plausible, else a default for the club. Shared by the shot pipeline and the
// Pipeline debug view, so both give the same number.
import type { Club } from './clubs.ts';
import type { SpeedSource } from './shot.ts';
import { clubheadSpeedFromFrames, wristClubSpeed, type ClubheadEstimate, type GrayFrame } from './speed.ts';
import type { Pt } from './homography.ts';

/** Default clubhead speed when neither estimate is usable: a mid-handicap 7-iron-ish 75 mph scaled by club. */
export const DEFAULT_SPEED = (tourMph: number) => tourMph * 0.82 * 0.44704;

export type SpeedChoice = {
  speedMps: number;
  source: SpeedSource;
  clubhead: ClubheadEstimate | null;
  wristMps: number | null;
  defaultMps: number;
};

export function chooseSpeed(
  club: Club,
  frames: GrayFrame[],
  beforeGray: Uint8Array | null,
  corners: Pt[] | null,
  mat: { widthCm: number; depthCm: number } | null,
  impactT: number,
  handSpeedPeak: number,
  heightCm: number,
): SpeedChoice {
  let clubhead: ClubheadEstimate | null = null;
  let speed: number | null = null;
  let source: SpeedSource = 'default';
  if (corners && mat && beforeGray && frames.length >= 2) {
    clubhead = clubheadSpeedFromFrames(frames, beforeGray, corners, mat.widthCm, mat.depthCm, impactT);
    if (clubhead.speedMps !== null) {
      speed = clubhead.speedMps;
      source = 'clubhead';
    }
  }
  const w = handSpeedPeak > 0 ? wristClubSpeed(handSpeedPeak, heightCm) : null;
  if (speed === null && w !== null && w > 8 && w < 75) {
    speed = w;
    source = 'wrist';
  }
  const def = DEFAULT_SPEED(club.tourClubMph);
  return { speedMps: speed ?? def, source, clubhead, wristMps: w, defaultMps: def };
}
