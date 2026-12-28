// Write the synthetic regression cases to tests/regression/ (run: npm run regression:cases).
// Each case is a 'swingcam-session/1' file. Most carry a generator recipe (small); one is
// stored in full device form (stills and replay frames as PNG, the landmark track) so the
// decode path real sessions take is exercised too. Expected values come from the generator's
// ground truth (swing script times, figure geometry, divot and sweep parameters, true mat
// corners), never from running the analysis, with tolerances.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clubById } from '../src/core/clubs.ts';
import { homographyFrom4, matRectCm, pxPerCmAt } from '../src/core/homography.ts';
import { estimateLaunch } from '../src/core/launch.ts';
import { simulate } from '../src/core/rk4.ts';
import { cmPerTorso } from '../src/core/scale.ts';
import { HAND_TO_HEAD } from '../src/core/speed.ts';
import { SESSION_FORMAT, toSessionFile, type Expect, type SessionFileV1 } from '../src/diag/sessionFile.ts';
import type { ClubId } from '../src/store/settings.ts';
import { pngCodec } from '../tests/helpers/png.ts';
import { DEFAULT_SETTINGS, recipeCorners, synthesize, type Recipe } from '../tests/helpers/sessionSynth.ts';
import { DEFAULT_SWING, figurePose, type SwingScript } from '../tests/helpers/synth.ts';

const dir = join(import.meta.dirname, '..', 'tests', 'regression');
mkdirSync(dir, { recursive: true });
for (const f of readdirSync(dir)) if (f.endsWith('.json')) rmSync(join(dir, f));

const W = 640, H = 360;
const D = { cx: 34, cy: 14, length: 11, width: 3.5, angleDeg: 4 };

/** Peak lead-wrist speed in the 0.1 s before impact, torso units per second (figure geometry). */
function handTruth(s: SwingScript): number {
  const lead = 15;
  const torso = (t: number) => {
    const l = figurePose(s, t, W, H).landmarks;
    return Math.hypot(((l[11].x + l[12].x) / 2 - (l[23].x + l[24].x) / 2) * (W / H), (l[11].y + l[12].y) / 2 - (l[23].y + l[24].y) / 2);
  };
  const T = torso(s.tTakeaway - 0.2);
  let peak = 0;
  const dt = 1 / s.fps;
  for (let t = s.tImpact - 0.1; t <= s.tImpact + 1e-9; t += dt / 4) {
    const a = figurePose(s, t - dt, W, H).landmarks[lead], b = figurePose(s, t, W, H).landmarks[lead];
    peak = Math.max(peak, Math.hypot((b.x - a.x) * (W / H), b.y - a.y) / dt / T);
  }
  return peak;
}

/** wristFallback: the streak is expected to be undetectable (too dim / noisy), so the clubhead
 *  speed must come from the wrists: the case checks the graceful fallback, not the streak. */
type Case = { name: string; note: string; recipe: Recipe; stored?: boolean; wristFallback?: boolean; extra?: Record<string, Expect> };

function expected(c: Case): Record<string, Expect> {
  const r = c.recipe;
  const s: SwingScript = { ...DEFAULT_SWING, ...r.swing, fps: r.fps };
  const set = { ...DEFAULT_SETTINGS, handedness: r.handedness ?? 'right', ...r.settings };
  const back = s.tTop - s.tTakeaway, down = s.tImpact - s.tTop;
  const hand = handTruth(s);
  const handMps = (hand * cmPerTorso(set.heightCm)) / 100;
  const matInScene = r.scene?.mat !== false;
  const matMode = set.matMode === 'mat' && matInScene;
  const divotFound = matMode && !!r.divot;
  const club = clubById(set.club as ClubId);
  const streak = matMode && !!r.sweep && !c.wristFallback;
  const speed = streak ? r.sweep!.speedMps * 0.99 : handMps * HAND_TO_HEAD;
  // a left-hander's case is the mirror image, so low point and path read the same
  const strike = matMode ? (divotFound ? { found: true, lowPointCm: r.divot!.cx - set.ballLineCm, pathDeg: r.divot!.angleDeg, faceDeg: r.divot!.angleDeg } : { found: false }) : null;
  const carry = simulate(estimateLaunch(club, speed, strike, set.handedness).launch).carryM;
  const e: Record<string, Expect> = {
    impactFound: { equals: true },
    handedness: { equals: set.handedness },
    mode: { equals: matMode ? 'mat' : 'noMat' },
    matFound: { equals: set.matMode === 'mat' && matInScene },
    tempo: { value: +(back / down).toFixed(3), tol: 0.4 },
    backswingS: { value: back, tol: 0.1 },
    downswingS: { value: down, tol: 0.05 },
    swayHeadCm: { value: 0, tol: 3 },
    swayHipCm: { value: 0, tol: 3 },
    handSpeedMps: { value: +handMps.toFixed(2), tol: +(0.2 * handMps).toFixed(2) },
    clubSpeedMps: { value: +speed.toFixed(2), tol: +((streak ? 0.12 : 0.2) * speed).toFixed(2) },
    speedSource: { equals: streak ? 'clubhead' : 'wrist' },
    // carry grows faster than linearly with speed: its tolerance is wider than the speed's
    carryM: { value: +carry.toFixed(1), tol: +((streak ? 0.3 : 0.4) * carry).toFixed(1) },
  };
  if (set.matMode === 'mat' && matInScene) {
    const corners = recipeCorners(r);
    const ppc = pxPerCmAt(homographyFrom4(matRectCm(60, 30), orderTLTRBRBL(corners)), { x: 30, y: 15 });
    e.pxPerCm = { value: +ppc.toFixed(3), tol: +(0.03 * ppc).toFixed(3) };
  }
  if (divotFound) {
    e.divotFound = { equals: true };
    e.lowPointCm = { value: +(r.divot!.cx - set.ballLineCm).toFixed(2), tol: 0.8 };
    e.pathDeg = { value: r.divot!.angleDeg, tol: 2.5 };
    e.divotLengthCm = { value: r.divot!.length, tol: 1.5 };
  } else if (matMode) {
    e.divotFound = { equals: false };
    e.pathDeg = { equals: null };
  } else {
    e.lowPointCm = { equals: null };
    e.pathDeg = { equals: null };
    e.faceDeg = { equals: null };
  }
  return { ...e, ...c.extra };
}

/** TL TR BR BL for a quad that is already in that order before an optional mirror. */
function orderTLTRBRBL(c: { x: number; y: number }[]) {
  return c[0].x < c[1].x ? c : [c[1], c[0], c[3], c[2]];
}

const base = (o: Partial<Recipe>): Recipe => ({ width: W, height: H, fps: 60, divot: D, sweep: { speedMps: 32, exposureS: 1 / 60 }, ...o });

const cases: Case[] = [
  { name: '01-baseline-60fps', note: 'plain floor, neutral light, default placement, 60 fps, full-frame shutter', recipe: base({}) },
  { name: '02-30fps-wood-warm-known-shutter', note: '30 fps, wood floor, warm light, 1/120 s shutter given in the settings', recipe: base({ fps: 30, scene: { floor: 'wood', light: 'warm' }, sweep: { speedMps: 28, exposureS: 1 / 120 }, settings: { exposureS: 1 / 120 } }) },
  { name: '03-left-handed-carpet-cool', note: 'left-hander (mirror image), carpet, cool LED light', recipe: base({ handedness: 'left', scene: { floor: 'carpet', light: 'cool' }, sweep: { speedMps: 30, exposureS: 1 / 60 } }) },
  { name: '04-tiles-tungsten-deep-shadow', note: 'tiles, tungsten light, a deep hard shadow over half the mat', recipe: base({ scene: { floor: 'tiles', light: 'tungsten', shadow: 'deep' }, sweep: { speedMps: 36, exposureS: 1 / 60 } }) },
  { name: '05-low-camera-partial-brush', note: 'camera near the floor (thin mat), wood, only half the fibres brushed', recipe: base({ scene: { floor: 'wood', placement: 'low', matColor: [46, 128, 58], brush: { fraction: 0.5, strength: 0.8 } }, sweep: { speedMps: 30, exposureS: 1 / 60 } }) },
  { name: '06-high-camera-concrete', note: 'camera above head height, concrete floor', recipe: base({ scene: { floor: 'concrete', placement: 'high' } }) },
  { name: '07-noisy-pose-drops-glitches', note: 'pose jitter, 8 % dropped frames, 3 % one-frame wrist glitches', recipe: base({ pose: { noise: 0.008, dropShare: 0.08, glitchShare: 0.03, seed: 5 } }) },
  { name: '08-trail-wrist-hidden', note: 'trail wrist hidden behind the lead arm from the top through impact', recipe: base({ pose: { hideTrailWrist: [3.0, 3.6] } }) },
  { name: '09-no-mat-mode-setting', note: 'no-mat mode chosen in the settings: tempo, sway, hand and club speed from the wrists, modelled flight; low point and path unavailable', recipe: base({ settings: { matMode: 'noMat' } }) },
  { name: '10-no-mat-in-view', note: 'mat mode but no mat on the floor: falls back to no-mat analysis', recipe: base({ scene: { floor: 'wood', mat: false }, divot: null }) },
  { name: '11-custom-blue-mat', note: 'a blue mat on wood, colour learned from a tap at its centre', recipe: base({ scene: { floor: 'wood', matColor: [40, 70, 150] }, customMatTap: true }) },
  { name: '12-fat-out-to-in', note: 'fat strike 3 cm behind the ball, out-to-in path of 6 degrees', recipe: base({ divot: { cx: 27, cy: 15, length: 10, width: 4, angleDeg: -6 } }) },
  { name: '13-thin-no-divot', note: 'thin strike: no divot on the mat', recipe: base({ divot: null }) },
  { name: '14-quick-tempo-2', note: 'tempo 2:1 (0.8 s back, 0.4 s down)', recipe: base({ swing: { tTop: 3.0 } }) },
  { name: '15-very-dim-room-falls-back', note: 'very dim room (40 % exposure) with heavy sensor noise: mat and divot still work, the streak is below the noise, so the clubhead speed falls back to the wrists', recipe: base({ scene: { exposure: 0.4, noise: 8 } }), wristFallback: true },
  { name: '16-driver-no-streak', note: 'driver, no streak visible (club off the mat band): clubhead speed from the wrists', recipe: base({ sweep: null, settings: { club: 'DR' }, divot: null }) },
  { name: '18-dim-room-streak', note: 'dim room (60 % exposure) with sensor noise: the streak still gives the clubhead speed', recipe: base({ scene: { exposure: 0.6, noise: 5 } }) },
  { name: '17-stored-device-format', note: 'the baseline swing at 480 x 270 stored as a device session file (PNG stills and frames, landmark track)', recipe: base({ width: 480, height: 270, frameWidth: 320 }), stored: true },
];

for (const c of cases) {
  const exp = expected(c);
  let file: SessionFileV1;
  if (c.stored) {
    // keep the file small: replay frames only for the three frames either side of impact
    const data = synthesize(c.recipe);
    const tImp = (c.recipe.swing?.tImpact ?? DEFAULT_SWING.tImpact);
    for (const f of data.frames) if (Math.abs(f.t - tImp) > 3.5 / c.recipe.fps) delete f.image;
    file = { ...toSessionFile(data, pngCodec, { note: c.note, version: 'synthetic', now: new Date('2026-12-27T00:00:00Z') }), source: 'synthetic', expected: exp };
  } else {
    file = { format: SESSION_FORMAT, createdAt: '2026-12-27T00:00:00.000Z', source: 'synthetic', note: c.note, settings: { ...DEFAULT_SETTINGS, handedness: c.recipe.handedness ?? 'right', ...c.recipe.settings }, aspect: W / H, customMat: null, manualCorners: null, synthetic: c.recipe, expected: exp };
  }
  const json = JSON.stringify(file, null, c.stored ? 0 : 2);
  writeFileSync(join(dir, `${c.name}.json`), json + '\n');
  console.log(`${c.name}.json  ${(json.length / 1024).toFixed(0)} KB`);
}
