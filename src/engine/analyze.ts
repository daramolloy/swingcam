// One shot from its inputs, pure (no DOM): the same code runs in the app (shotPipeline) and in
// the regression harness on recorded or synthetic sessions (tests/unit/v2-regression.test.ts).
//
//   analyzeShot     timing + stills + frames around impact -> divot, clubhead speed, flight
//   analyzeSession  a whole recorded session: pose filter and swing machine over the landmark
//                   track, mat fit on the "before" still, then analyzeShot
//
// Modes. 'mat': the mat gives the scale, the divot (low point, path, face) and the streak speed.
// 'noMat' (or no mat found): tempo, sway, hand speed, clubhead speed from the wrists and a
// modelled flight with a neutral strike; low point, path and face are unavailable.
import { clubById } from '../core/clubs.ts';
import type { Pt } from '../core/homography.ts';
import { orderCorners } from '../core/homography.ts';
import { cmPerTorso } from '../core/scale.ts';
import { modelShot, type ShotModel, type SpeedSource } from '../core/shot.ts';
import { toGray, wristClubSpeed, clubheadSpeedFromFrames, type GrayFrame } from '../core/speed.ts';
import { SwingStateMachine, type SwingEvent, type SwingTiming } from '../core/swingState.ts';
import { inferHandedness, PoseFilter, type HandednessGuess } from '../pose/poseFilter.ts';
import type { Landmark } from '../pose/pose.ts';
import type { ClubId } from '../store/settings.ts';
import type { CV } from '../vision/cv.ts';
import { canonicalize, type CustomMat } from '../vision/customMat.ts';
import { analyzeDivot, type DivotResult } from '../vision/divot.ts';
import { fitMatRobust } from '../vision/illumination.ts';
import { fitFromCorners, type ImageLike, type MatFit } from '../vision/matFit.ts';
import { DEFAULT_MAT, withSize } from '../vision/matProfile.ts';
import { streakSpeed, type StreakEstimate } from '../vision/streak.ts';

export type MatMode = 'mat' | 'noMat';
export type Badge = 'measured' | 'estimated' | 'modelled' | 'unavailable';

export type AnalysisSettings = {
  handedness: 'right' | 'left';
  heightCm: number;
  club: ClubId;
  ballLineCm: number;
  matWidthCm: number;
  matDepthCm: number;
  matMode: MatMode;
  /** per-club carry calibration multiplier (1 = none) */
  calibration: number;
  /** camera shutter time if known, seconds (null: assume the frame interval) */
  exposureS?: number | null;
};

export type SpeedMethod = 'streak-pair' | 'streak-exposure' | 'track' | 'wrist' | 'default';

export type ShotInputs = {
  timing: SwingTiming;
  fit: MatFit | null;
  before: ImageLike | null;
  after: ImageLike | null;
  /** grey frames around impact at the replay resolution, and the before still at that size */
  frames: GrayFrame[];
  beforeSmall: Uint8Array | null;
  /** replay px per full-resolution px */
  frameScale: number;
  customMat: CustomMat | null;
};

export type Analysis = {
  mode: MatMode;
  /** why the mode is noMat when the setting was mat ('' otherwise) */
  modeReason: string;
  tempo: number;
  backswingS: number;
  downswingS: number;
  swayHeadCm: number;
  swayHipCm: number;
  handSpeedMps: number;
  clubSpeedMps: number;
  speedSource: SpeedSource;
  speedMethod: SpeedMethod;
  /** the streak estimate with its sightings (null when no mat or no frames) */
  streak: StreakEstimate | null;
  divot: DivotResult | null;
  lowPointCm: number | null;
  pathDeg: number | null;
  faceDeg: number | null;
  model: ShotModel;
  badges: Record<'tempo' | 'sway' | 'handSpeed' | 'clubSpeed' | 'lowPoint' | 'path' | 'face' | 'flight', Badge>;
  unavailable: string[];
};

/** mean streak length below which the head was frozen by the shutter (no blur), cm */
const FROZEN_STREAK_CM = 8;

/** Default clubhead speed when nothing else is usable: a mid-handicap swing scaled by club. */
const DEFAULT_SPEED = (tourMph: number) => tourMph * 0.82 * 0.44704;

export function analyzeShot(cv: CV | null, inp: ShotInputs, s: AnalysisSettings): Analysis {
  const club = clubById(s.club);
  const t = inp.timing;
  const k = cmPerTorso(s.heightCm);
  const prep = (img: ImageLike) => (inp.customMat ? canonicalize(img, inp.customMat) : img);
  let mode: MatMode = s.matMode;
  let modeReason = '';
  if (mode === 'mat' && !inp.fit) {
    mode = 'noMat';
    modeReason = 'mat not found';
  }
  const profile = withSize(DEFAULT_MAT, s.matWidthCm, s.matDepthCm);

  let divot: DivotResult | null = null;
  if (mode === 'mat' && cv && inp.fit && inp.before && inp.after) {
    try {
      divot = analyzeDivot(cv, prep(inp.before), prep(inp.after), inp.fit, profile, { ballLineCm: s.ballLineCm, handedness: s.handedness });
    } catch {
      divot = null;
    }
  }

  // clubhead speed: streak (mat scale), then the old head track, then the wrists
  let speed: number | null = null;
  let source: SpeedSource = 'default';
  let method: SpeedMethod = 'default';
  let streak: StreakEstimate | null = null;
  if (mode === 'mat' && inp.fit && inp.beforeSmall && inp.frames.length) {
    const corners = inp.fit.corners.map((p) => ({ x: p.x * inp.frameScale, y: p.y * inp.frameScale }));
    const st = (streak = streakSpeed(inp.frames, inp.beforeSmall, corners, inp.fit.widthCm, inp.fit.depthCm, t.impactT, { exposureS: s.exposureS ?? undefined }));
    // sharp sightings (shorter than a club head): the shutter froze the head, the streak carries
    // no blur and one pair of centres is noisier than the head track over all sightings
    const frozen = st.method === 'pair' && st.sightings.length > 0 && st.sightings.reduce((a, x) => a + x.lengthCm, 0) / st.sightings.length < FROZEN_STREAK_CM;
    const tr = st.speedMps === null || frozen ? clubheadSpeedFromFrames(inp.frames, inp.beforeSmall, corners, inp.fit.widthCm, inp.fit.depthCm, t.impactT) : null;
    if (tr && tr.speedMps !== null) {
      speed = tr.speedMps;
      source = 'clubhead';
      method = 'track';
    } else if (st.speedMps !== null) {
      speed = st.speedMps;
      source = 'clubhead';
      method = st.method === 'pair' ? 'streak-pair' : 'streak-exposure';
    }
  }
  const handSpeedMps = (t.handSpeedPeak * k) / 100;
  if (speed === null && t.handSpeedPeak > 0) {
    const w = wristClubSpeed(t.handSpeedPeak, s.heightCm);
    if (w > 8 && w < 75) {
      speed = w;
      source = 'wrist';
      method = 'wrist';
    }
  }
  if (speed === null) speed = DEFAULT_SPEED(club.tourClubMph);
  const strike = mode === 'mat' ? divot : null;
  const model = modelShot(club, speed, source, s.calibration || 1, strike, s.handedness);
  const unavailable = mode === 'noMat' ? ['lowPoint', 'path', 'face'] : divot?.found ? [] : ['path', 'face'];
  return {
    mode,
    modeReason,
    tempo: t.tempo,
    backswingS: t.backswingS,
    downswingS: t.downswingS,
    swayHeadCm: t.swayHead * k,
    swayHipCm: t.swayHip * k,
    handSpeedMps,
    clubSpeedMps: speed,
    speedSource: source,
    speedMethod: method,
    streak,
    divot,
    lowPointCm: mode === 'mat' && divot?.found ? divot.lowPointCm! : null,
    pathDeg: mode === 'mat' && divot?.found ? divot.pathDeg! : null,
    faceDeg: mode === 'mat' && divot?.found ? divot.faceDeg! : null,
    model,
    badges: {
      tempo: 'measured',
      sway: 'estimated',
      handSpeed: 'estimated',
      clubSpeed: method === 'default' ? 'modelled' : 'estimated',
      lowPoint: mode === 'mat' && divot?.found ? 'measured' : 'unavailable',
      path: mode === 'mat' && divot?.found ? 'estimated' : 'unavailable',
      face: mode === 'mat' && divot?.found ? 'estimated' : 'unavailable',
      flight: 'modelled',
    },
    unavailable,
  };
}

// ------------------------------------------------------------------ whole sessions

export type SessionStill = { t: number; image: ImageLike };
export type SessionFrame = { t: number; landmarks: Landmark[] | null; image?: ImageLike };
export type SessionData = {
  settings: AnalysisSettings;
  /** camera frame width / height (the swing machine works in aspect-corrected units) */
  aspect: number;
  customMat: CustomMat | null;
  /** manual corners at the stills' resolution, or null for the auto fit */
  manualCorners: Pt[] | null;
  stills: { before: SessionStill | null; after: SessionStill | null };
  frames: SessionFrame[];
};

export type SessionAnalysis = {
  impactFound: boolean;
  events: SwingEvent['type'][];
  handedness: HandednessGuess;
  fit: MatFit | null;
  fitVariant: string;
  shot: Analysis | null;
};

/** Area-average resize of an RGBA image to grey at (w, h). */
export function grayResized(img: ImageLike, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const sx = img.width / w, sy = img.height / h;
  const g = toGray(img);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let yy = Math.floor(y * sy); yy < Math.min(img.height, Math.ceil((y + 1) * sy)); yy++)
        for (let xx = Math.floor(x * sx); xx < Math.min(img.width, Math.ceil((x + 1) * sx)); xx++) { s += g[yy * img.width + xx]; n++; }
      out[y * w + x] = n ? Math.round(s / n) : 0;
    }
  return out;
}

export function analyzeSession(cv: CV, d: SessionData): SessionAnalysis {
  const s = d.settings;
  const filter = new PoseFilter();
  const sm = new SwingStateMachine({ aspect: d.aspect, handedness: s.handedness });
  const events: SwingEvent['type'][] = [];
  let timing: SwingTiming | null = null;
  const track: { t: number; lm: Landmark[] }[] = [];
  for (const f of d.frames) {
    const lm = filter.update(f.t, f.landmarks);
    if (lm) track.push({ t: f.t, lm });
    for (const e of sm.update(f.t, lm)) {
      events.push(e.type);
      if (e.type === 'impact' && !timing) timing = e.timing;
    }
  }
  const handedness = inferHandedness(track);
  const before = d.stills.before?.image ?? null, after = d.stills.after?.image ?? null;
  let fit: MatFit | null = null;
  let fitVariant = 'none';
  if (s.matMode === 'mat' && before) {
    if (d.manualCorners) {
      fit = fitFromCorners(orderCorners(d.manualCorners), s.matWidthCm, s.matDepthCm, 'manual');
      fitVariant = 'manual';
    } else {
      const profile = withSize(DEFAULT_MAT, s.matWidthCm, s.matDepthCm);
      const r = fitMatRobust(cv, before, profile, d.customMat ? { prep: (x) => canonicalize(x, d.customMat!) } : {});
      fit = r.fit;
      fitVariant = r.variant;
    }
  }
  if (!timing) return { impactFound: false, events, handedness, fit, fitVariant, shot: null };
  const imp = (timing as SwingTiming).impactT;
  const near = d.frames.filter((f) => f.image && Math.abs(f.t - imp) < 0.15);
  const frames: GrayFrame[] = near.map((f) => ({ t: f.t, gray: toGray(f.image!), width: f.image!.width, height: f.image!.height }));
  const fw = frames[0]?.width ?? 0, fh = frames[0]?.height ?? 0;
  const beforeSmall = before && fw ? grayResized(before, fw, fh) : null;
  const shot = analyzeShot(cv, { timing, fit, before, after, frames, beforeSmall, frameScale: before && fw ? fw / before.width : 1, customMat: d.customMat }, s);
  return { impactFound: true, events, handedness, fit, fitVariant, shot };
}
