// Pipeline debug: the nine stages of swingcam computed from one snapshot (PipelineInput), each
// with a status (green / amber / red / idle), a one-line reason, its key numbers and the data its
// picture is drawn from. Pure (no DOM): it runs on a live snapshot, on the last swing, on a
// diagnostics file loaded back in, and in the unit tests. Nothing here runs unless the Pipeline
// view is open.
import { clubById } from '../core/clubs.ts';
import { applyH, type Pt } from '../core/homography.ts';
import { estimateLaunch, type LaunchEstimate, type StrikeInput } from '../core/launch.ts';
import { forcesAt, simulate, type Flight, type Forces } from '../core/rk4.ts';
import { cmPerTorso } from '../core/scale.ts';
import { toGray, type GrayFrame } from '../core/speed.ts';
import { chooseSpeed, type SpeedChoice } from '../core/speedChoice.ts';
import type { SwingTiming } from '../core/swingState.ts';
import type { TracePoint } from '../engine/session.ts';
import type { Landmark } from '../pose/pose.ts';
import type { Settings } from '../store/settings.ts';
import { dist, offline } from '../ui/format.ts';
import type { CV } from '../vision/cv.ts';
import { analyzeDivot, warpTopDown, type DivotDebug, type DivotResult } from '../vision/divot.ts';
import { fitFromCorners, fitMatDebug, matShiftCm, type FitDebug, type ImageLike, type MatFit } from '../vision/matFit.ts';
import { DEFAULT_MAT, withSize } from '../vision/matProfile.ts';

export type Img = ImageLike;
export type StageId = 'camera' | 'pose' | 'swing' | 'ring' | 'mat' | 'divot' | 'speed' | 'launch' | 'flight';
export type Status = 'green' | 'amber' | 'red' | 'idle';
export type Metric = { label: string; value: string; est?: boolean };

export type PipelineInput = {
  source: 'live' | 'swing' | 'file';
  label: string;
  version: { sha: string; builtAt: string };
  settings: Settings;
  camera: {
    width: number;
    height: number;
    fps: number;
    askedFps: number;
    /** a test clip stepped frame by frame (no real-time limits) */
    clip: boolean;
    frames: number;
    lastFrameAgeMs: number | null;
    readyState: number;
    paused: boolean;
    rvfc: boolean;
    state: string;
    frameSource: string;
    trackSettings: Record<string, unknown> | null;
    frame: Img | null;
    /** the frames pose and the swing buffer actually took (absent in older diagnostics files) */
    consumed?: { frames: number; fps: number; lastFrameAgeMs: number | null };
    /** the engine's last error ('' none; absent in older files) */
    lastError?: string;
  };
  pose: {
    landmarks: Landmark[] | null;
    image: Img | null;
    delegate: string;
    steadyMs: number;
    warmupMs: number;
    summary: string;
    frames: number;
    detected: number;
    /** the last pose failure: model load, delegate init, detect ('' none; absent in older files) */
    error?: string;
    failures?: number;
    /** the pose watchdog's steps, oldest first (absent in older files) */
    recovery?: string[];
  };
  swing: { trace: TracePoint[]; events: { type: string; t: number }[]; timing: SwingTiming | null; state: string };
  ring: {
    /** a sample of the buffered frames (all of them near impact) */
    frames: { t: number; image: Img }[];
    /** how many frames the buffer held, over how long */
    count?: number;
    spanS?: number;
    beforeT: number | null;
    afterT: number | null;
    impactT: number | null;
  } | null;
  /** the frame the mat is fitted on (live: now; swing: the 'before' still) */
  matFrame: Img | null;
  shot: { before: Img; after: Img; speedFrames: { t: number; image: Img }[]; timing: SwingTiming } | null;
};

export type Stage<T = unknown> = { id: StageId; n: number; title: string; status: Status; reason: string; metrics: Metric[]; data: T };

export const STAGE_TITLES: Record<StageId, string> = {
  camera: 'Camera',
  pose: 'Pose',
  swing: 'Swing state',
  ring: 'Ring buffer',
  mat: 'Mat',
  divot: 'Divot',
  speed: 'Speed',
  launch: 'Launch',
  flight: 'Flight',
};
export const STAGE_ORDER: StageId[] = ['camera', 'pose', 'swing', 'ring', 'mat', 'divot', 'speed', 'launch', 'flight'];

const f1 = (x: number) => x.toFixed(1);
const f0 = (x: number) => x.toFixed(0);
const sgn = (x: number, d = 1) => (x > 0 ? '+' : '') + x.toFixed(d);
const MPS_MPH = 2.236936;

// ------------------------------------------------------------------------------------------ 1
export type CameraData = { frame: Img | null; meanLuma: number; darkPct: number; clipPct: number; histogram: number[] };

export function lumaStats(img: Img) {
  const hist = new Array(32).fill(0);
  let sum = 0, n = 0, dark = 0, clip = 0;
  const d = img.data;
  for (let i = 0; i < d.length; i += 16) {
    const y = (77 * d[i] + 150 * d[i + 1] + 29 * d[i + 2]) >> 8;
    sum += y;
    n++;
    hist[y >> 3]++;
    if (y < 16) dark++;
    if (y > 250) clip++;
  }
  return { meanLuma: sum / n, darkPct: (100 * dark) / n, clipPct: (100 * clip) / n, histogram: hist.map((h) => h / n) };
}

function cameraStage(inp: PipelineInput): Stage<CameraData> {
  const c = inp.camera;
  const stats = c.frame ? lumaStats(c.frame) : { meanLuma: 0, darkPct: 0, clipPct: 0, histogram: [] };
  let status: Status = 'green';
  let reason = `${c.width}×${c.height} at ${f1(c.fps)} fps`;
  const ageS = c.lastFrameAgeMs === null ? null : c.lastFrameAgeMs / 1000;
  const err = c.lastError ? ` · last error: ${c.lastError}` : '';
  const k = c.consumed;
  if (k) {
    // judged on the frames pose and the swing buffer actually took, not the frame clock's view
    const fps = c.clip ? c.fps : k.fps;
    const age = k.lastFrameAgeMs;
    const nums = `${k.frames} frames · ${f1(fps)} fps · last ${age === null ? '—' : age < 10_000 ? `${f0(age)} ms` : `${f0(age / 1000)} s`} ago`;
    const stale = inp.source === 'live' && !c.clip && (age === null || age > 3000);
    reason = `${c.width}×${c.height} · ${nums}`;
    if (k.frames === 0 && !c.frame) [status, reason] = ['red', `no camera frames reached pose (${c.frameSource})${err}`];
    else if (stale && c.paused) [status, reason] = ['red', `video paused (tap the probe to resume) · ${nums}${err}`];
    else if (stale) [status, reason] = ['red', `frames stopped reaching pose: ${nums} (${c.frameSource}, video ${c.paused ? 'paused' : 'playing'}, readyState ${c.readyState})${err}`];
    else if (fps < 25) [status, reason] = ['amber', `${f1(fps)} fps: below 25, swing timing is coarse · ${nums}`];
    else if (!c.clip && c.askedFps >= 60 && fps < 50) [status, reason] = ['amber', `${f0(fps)} of ${c.askedFps} fps: more light lets the camera run at 60 · ${nums}`];
    else if (c.frame && stats.meanLuma < 60) [status, reason] = ['amber', `dark picture (mean ${f0(stats.meanLuma)}/255): add light`];
    else if (c.frame && stats.clipPct > 5) [status, reason] = ['amber', `${f0(stats.clipPct)}% of the picture is blown out`];
    else if (err) reason += err;
  } else if (c.frames === 0 && !c.frame) [status, reason] = ['red', 'no camera frames received'];
  else if (c.paused && !c.clip && inp.source === 'live') [status, reason] = ['red', 'video paused (tap the probe to resume)'];
  else if (inp.source === 'live' && ageS !== null && ageS > 3) [status, reason] = ['red', `no frames for ${f0(ageS)} s`];
  else if (inp.source === 'live' && c.state !== 'ok' && !c.clip) [status, reason] = ['red', c.state];
  else if (c.fps < 25) [status, reason] = ['amber', `${f1(c.fps)} fps: below 25, swing timing is coarse`];
  else if (!c.clip && c.askedFps >= 60 && c.fps < 50) [status, reason] = ['amber', `${f0(c.fps)} of ${c.askedFps} fps: more light lets the camera run at 60`];
  else if (c.frame && stats.meanLuma < 60) [status, reason] = ['amber', `dark picture (mean ${f0(stats.meanLuma)}/255): add light`];
  else if (c.frame && stats.clipPct > 5) [status, reason] = ['amber', `${f0(stats.clipPct)}% of the picture is blown out`];
  const ts = c.trackSettings ?? {};
  const metrics: Metric[] = [
    { label: 'Resolution', value: `${c.width}×${c.height}` },
    { label: 'Frame rate', value: `${f1(c.fps)} fps (asked ${c.askedFps || '?'})` },
    ...(k
      ? [
          { label: 'Frames to pose', value: String(k.frames) },
          { label: 'Pose frame rate', value: `${f1(k.fps)} fps` },
          { label: 'Last frame to pose', value: k.lastFrameAgeMs === null ? '—' : `${f0(k.lastFrameAgeMs)} ms ago` },
          { label: 'Frame clock', value: `${c.frames} frames · last ${c.lastFrameAgeMs === null ? '—' : `${f0(c.lastFrameAgeMs)} ms ago`} · ${c.state}` },
        ]
      : [
          { label: 'Frames received', value: String(c.frames) },
          { label: 'Last frame', value: c.lastFrameAgeMs === null ? '—' : `${f0(c.lastFrameAgeMs)} ms ago` },
        ]),
    { label: 'Video', value: `${c.paused ? 'paused' : 'playing'} · readyState ${c.readyState}` },
    { label: 'Frame callback', value: `${c.rvfc ? 'rVFC' : 'no rVFC'} · ${c.frameSource}` },
    { label: 'Brightness', value: c.frame ? `${f0(stats.meanLuma)}/255 · ${f1(stats.darkPct)}% black · ${f1(stats.clipPct)}% blown` : '—' },
  ];
  for (const k of ['exposureMode', 'exposureTime', 'iso', 'whiteBalanceMode', 'frameRate', 'facingMode'])
    if (ts[k] !== undefined) metrics.push({ label: k, value: String(ts[k]) });
  if (c.lastError) metrics.push({ label: 'Last error', value: c.lastError });
  return { id: 'camera', n: 1, title: STAGE_TITLES.camera, status, reason, metrics, data: { frame: c.frame, ...stats } };
}

// ------------------------------------------------------------------------------------------ 2
export const KEYPOINTS: [number, string][] = [
  [0, 'nose'], [11, 'L shoulder'], [12, 'R shoulder'], [13, 'L elbow'], [14, 'R elbow'], [15, 'L wrist'], [16, 'R wrist'],
  [23, 'L hip'], [24, 'R hip'], [25, 'L knee'], [26, 'R knee'], [27, 'L ankle'], [28, 'R ankle'],
];
export type PoseData = { image: Img | null; landmarks: Landmark[] | null; low: string[] };

function poseStage(inp: PipelineInput): Stage<PoseData> {
  const p = inp.pose, lm = p.landmarks;
  const metrics: Metric[] = [
    { label: 'Delegate', value: p.delegate || '—' },
    { label: 'Pose time', value: p.steadyMs ? `${f0(p.steadyMs)} ms steady · ${f0(p.warmupMs)} ms warm-up` : '—' },
    { label: 'Frames with a person', value: p.frames ? `${p.detected} of ${p.frames} (${f0((100 * p.detected) / p.frames)}%)` : '—' },
  ];
  if (p.error) metrics.push({ label: 'Pose error', value: `${p.error}${p.failures ? ` (${p.failures} failed calls)` : ''}` });
  for (const [i, step] of (p.recovery ?? []).entries()) metrics.push({ label: `Watchdog ${i + 1}`, value: step });
  // pose itself failing (model load, delegate init, every detect call): say so with the error text
  if (p.error && !lm && (p.frames === 0 || p.detected === 0 || (p.failures ?? 0) > 0))
    return { id: 'pose', n: 2, title: STAGE_TITLES.pose, status: 'red', reason: `pose failed: ${p.error}`, metrics, data: { image: p.image, landmarks: null, low: [] } };
  if (!lm && !p.image) return { id: 'pose', n: 2, title: STAGE_TITLES.pose, status: 'idle', reason: 'no pose data in this snapshot', metrics, data: { image: null, landmarks: null, low: [] } };
  if (!lm) return { id: 'pose', n: 2, title: STAGE_TITLES.pose, status: 'red', reason: 'no person found in the frame', metrics, data: { image: p.image, landmarks: null, low: [] } };
  const vis = KEYPOINTS.map(([i, name]) => ({ name, v: lm[i]?.visibility ?? 0 }));
  const mean = vis.reduce((a, b) => a + b.v, 0) / vis.length;
  const low = vis.filter((x) => x.v < 0.5).map((x) => x.name);
  metrics.push({ label: 'Mean confidence', value: `${f0(100 * mean)}% over ${vis.length} key points` });
  metrics.push({ label: 'Low confidence', value: low.length ? low.join(', ') : 'none' });
  let status: Status = 'green';
  let reason = `person found, ${vis.length - low.length} of ${vis.length} key points confident`;
  if (mean < 0.6) [status, reason] = ['amber', `low confidence (${f0(100 * mean)}%): ${low.join(', ') || 'all points'}`];
  else if (p.error) [status, reason] = ['amber', `person found; ${p.error}`];
  else if (!inp.camera.clip && inp.camera.fps > 0 && p.steadyMs > 1000 / Math.max(inp.camera.fps, 15) + 5) [status, reason] = ['amber', `pose ${f0(p.steadyMs)} ms per frame: slower than the camera, frames are skipped`];
  return { id: 'pose', n: 2, title: STAGE_TITLES.pose, status, reason, metrics, data: { image: p.image, landmarks: lm, low } };
}

// ------------------------------------------------------------------------------------------ 3
export type SwingData = { trace: TracePoint[]; events: { type: string; t: number }[]; timing: SwingTiming | null };

function swingStage(inp: PipelineInput): Stage<SwingData> {
  const s = inp.swing, t = s.timing;
  const data = { trace: s.trace, events: s.events, timing: t };
  if (!t) {
    const reason = s.state === 'IDLE' || !s.state ? 'no swing yet: stand still at address for 1 s, then swing' : `in progress (${s.state})`;
    return { id: 'swing', n: 3, title: STAGE_TITLES.swing, status: 'idle', reason, metrics: [{ label: 'State', value: s.state || '—' }], data };
  }
  const k = cmPerTorso(inp.settings.heightCm);
  const ev = (type: string) => s.events.find((e) => e.type === type)?.t;
  const finish = ev('after');
  const metrics: Metric[] = [
    { label: 'Tempo', value: `${t.tempo.toFixed(2)} : 1` },
    { label: 'Backswing', value: `${t.backswingS.toFixed(3)} s` },
    { label: 'Downswing', value: `${t.downswingS.toFixed(3)} s` },
    { label: 'Address → takeaway → top → impact', value: [t.addressT, t.takeawayT, t.topT, t.impactT].map((x) => x.toFixed(2)).join(' → ') + ' s' },
    { label: 'Finish', value: finish !== undefined ? `${finish.toFixed(2)} s` : '—' },
    { label: 'Head / hip sway', value: `${sgn(t.swayHead * k)} / ${sgn(t.swayHip * k)} cm` },
    { label: 'Hand speed peak', value: `${f1(t.handSpeedPeak)} torso/s`, est: true },
  ];
  const ok = t.tempo >= 1.5 && t.tempo <= 5.5;
  return {
    id: 'swing', n: 3, title: STAGE_TITLES.swing,
    status: ok ? 'green' : 'amber',
    reason: ok ? `swing detected, tempo ${t.tempo.toFixed(1)} : 1` : `tempo ${t.tempo.toFixed(1)} : 1 is outside 1.5–5.5: check where the top was detected`,
    metrics, data,
  };
}

// ------------------------------------------------------------------------------------------ 4
export type RingData = NonNullable<PipelineInput['ring']>;

function ringStage(inp: PipelineInput): Stage<RingData> {
  const r = inp.ring;
  if (!r || r.frames.length < 2) {
    return { id: 'ring', n: 4, title: STAGE_TITLES.ring, status: 'idle', reason: 'no swing captured yet', metrics: [], data: { frames: [], beforeT: null, afterT: null, impactT: null } };
  }
  const span = r.spanS ?? r.frames[r.frames.length - 1].t - r.frames[0].t;
  const count = r.count ?? r.frames.length;
  const fps = (count - 1) / Math.max(span, 1e-6);
  const metrics: Metric[] = [
    { label: 'Frames buffered', value: `${count} over ${span.toFixed(2)} s (${f0(fps)} fps)` },
    { label: 'Kept in this snapshot', value: `${r.frames.length} (all within 0.15 s of impact, every third elsewhere)` },
    { label: 'Frame size', value: `${r.frames[0].image.width}×${r.frames[0].image.height}` },
    { label: 'Before (takeaway)', value: r.beforeT !== null ? `${r.beforeT.toFixed(2)} s` : '—' },
    { label: 'Impact', value: r.impactT !== null ? `${r.impactT.toFixed(2)} s` : '—' },
    { label: 'After (finish)', value: r.afterT !== null ? `${r.afterT.toFixed(2)} s` : '—' },
  ];
  let status: Status = 'green';
  let reason = `${count} frames over ${span.toFixed(1)} s, before and after marked`;
  if (r.beforeT === null || r.afterT === null) [status, reason] = ['amber', 'before or after still missing'];
  else if (span < 1) [status, reason] = ['amber', `only ${span.toFixed(2)} s buffered`];
  return { id: 'ring', n: 4, title: STAGE_TITLES.ring, status, reason, metrics, data: r };
}

// ------------------------------------------------------------------------------------------ 5
export type MatData = { frame: Img | null; debug: FitDebug | null; fit: MatFit | null; manual: boolean; topdown: Img | null; ppcTopdown: number };

function matStage(inp: PipelineInput, cv: CV | null): Stage<MatData> {
  const s = inp.settings;
  const frame = inp.matFrame;
  const empty: MatData = { frame, debug: null, fit: null, manual: false, topdown: null, ppcTopdown: 4 };
  if (!frame) return { id: 'mat', n: 5, title: STAGE_TITLES.mat, status: 'idle', reason: 'no frame to fit the mat on', metrics: [], data: empty };
  if (!cv) return { id: 'mat', n: 5, title: STAGE_TITLES.mat, status: 'idle', reason: 'OpenCV is loading…', metrics: [], data: empty };
  const profile = withSize(DEFAULT_MAT, s.matWidthCm, s.matDepthCm);
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const dbg = fitMatDebug(cv, frame, profile, s.matColor);
  const ms = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
  const man = s.manualCorners && s.manualCorners.w === frame.width && s.manualCorners.h === frame.height ? fitFromCorners(s.manualCorners.corners, s.matWidthCm, s.matDepthCm, 'manual') : null;
  const fit = man ?? dbg.fit;
  let status: Status;
  let reason: string;
  const largest = dbg.candidates[0];
  if (man) {
    if (dbg.fit) {
      const off = matShiftCm(man, dbg.fit);
      [status, reason] = off > 3 ? ['amber', `manual corners; the auto fit is ${f0(off)} cm away`] : ['green', `manual corners; the auto fit agrees within ${f1(off)} cm`];
    } else [status, reason] = ['amber', `manual corners in use; auto fit: ${largest ? `largest green area ${f1(largest.areaPct)}% of frame, ${largest.reason}` : dbg.reason}`];
  } else if (dbg.fit) [status, reason] = ['green', `quadrilateral found (${dbg.fit.method}), ${(10 / dbg.fit.pxPerCm).toFixed(1)} mm per px`];
  else [status, reason] = ['red', largest ? `no quadrilateral: largest green area ${f1(largest.areaPct)}% of frame, ${largest.reason}` : `no quadrilateral: ${dbg.reason}`];
  const ppcTop = 4;
  const topdown = fit ? warpTopDown(cv, frame, fit, ppcTop) : null;
  const metrics: Metric[] = [
    { label: 'Mask', value: `${f1(dbg.maskPct)}% of the frame` },
    { label: 'Colour', value: `hue ${s.matColor.hueMin}–${s.matColor.hueMax}°, sat ≥ ${s.matColor.satMin}, value ≥ ${s.matColor.valMin}` },
    { label: 'Candidates', value: String(dbg.candidates.length) },
    { label: 'Method', value: fit ? fit.method : '—' },
    { label: 'Scale', value: fit ? `${(10 / fit.pxPerCm).toFixed(2)} mm per px (${fit.pxPerCm.toFixed(2)} px/cm)` : '—' },
    { label: 'Mat', value: `${s.matWidthCm} × ${s.matDepthCm} cm` },
    { label: 'Fit time', value: `${f0(ms)} ms` },
  ];
  return { id: 'mat', n: 5, title: STAGE_TITLES.mat, status, reason, metrics, data: { frame, debug: dbg, fit, manual: !!man, topdown, ppcTopdown: ppcTop } };
}

// ------------------------------------------------------------------------------------------ 6
export type DivotData = { debug: Partial<DivotDebug> | null; result: DivotResult | null; ballLineCm: number; handedness: 'right' | 'left' };

function divotStage(inp: PipelineInput, cv: CV | null, fit: MatFit | null): Stage<DivotData> {
  const s = inp.settings;
  const none: DivotData = { debug: null, result: null, ballLineCm: s.ballLineCm, handedness: s.handedness };
  if (!inp.shot) return { id: 'divot', n: 6, title: STAGE_TITLES.divot, status: 'idle', reason: 'no swing yet', metrics: [], data: none };
  if (!cv) return { id: 'divot', n: 6, title: STAGE_TITLES.divot, status: 'idle', reason: 'OpenCV is loading…', metrics: [], data: none };
  if (!fit) return { id: 'divot', n: 6, title: STAGE_TITLES.divot, status: 'red', reason: 'no mat fit: see the Mat stage', metrics: [], data: none };
  const debug: Partial<DivotDebug> = {};
  const profile = withSize(DEFAULT_MAT, s.matWidthCm, s.matDepthCm);
  const res = analyzeDivot(cv, inp.shot.before, inp.shot.after, fit, profile, { ballLineCm: s.ballLineCm, handedness: s.handedness, debug });
  const metrics: Metric[] = [
    { label: 'Threshold', value: `excess-green drop > ${profile.divotDrop} where the mat was green (> ${profile.minExcessGreen})` },
    { label: 'Blob', value: `${f1(debug.blobAreaCm2 ?? 0)} cm² (needs 2)` },
  ];
  if (!res.found) {
    return { id: 'divot', n: 6, title: STAGE_TITLES.divot, status: 'amber', reason: `no divot: brushed area ${f1(debug.blobAreaCm2 ?? 0)} cm² (a thin strike, or a wood swept off the top)`, metrics, data: { debug, result: res, ballLineCm: s.ballLineCm, handedness: s.handedness } };
  }
  metrics.push(
    { label: 'Size', value: `${f1(res.lengthCm!)} × ${f1(res.widthCm!)} cm` },
    { label: 'Centroid', value: `${f1(res.centroidCm!.x)}, ${f1(res.centroidCm!.y)} cm` },
    { label: 'Low point', value: `${sgn(res.lowPointCm!)} cm ${res.lowPointCm! >= 0 ? 'ahead of' : 'behind'} the ball line`, est: true },
    { label: 'Path', value: `${sgn(res.pathDeg!)}° (${res.pathDeg! >= 0 ? 'in-to-out' : 'out-to-in'})`, est: true },
    { label: 'Face', value: `${sgn(res.faceDeg!)}° (entry-edge skew ${sgn(res.skewDeg!)}°)`, est: true },
  );
  return {
    id: 'divot', n: 6, title: STAGE_TITLES.divot, status: 'green',
    reason: `divot ${f1(res.lengthCm!)} × ${f1(res.widthCm!)} cm, low point ${sgn(res.lowPointCm!)} cm, path ${sgn(res.pathDeg!)}°`,
    metrics, data: { debug, result: res, ballLineCm: s.ballLineCm, handedness: s.handedness },
  };
}

// ------------------------------------------------------------------------------------------ 7
export type SpeedData = {
  frames: { t: number; image: Img }[];
  corners: Pt[] | null;
  /** sightings mapped back into ring-frame pixels */
  sightings: { t: number; px: Pt }[];
  /** dark-difference mask of the frame nearest impact, ring-frame size */
  diff: { t: number; mask: Uint8Array; width: number; height: number; y0: number; y1: number } | null;
  choice: SpeedChoice | null;
  calibration: number;
  clubMps: number;
};

/** Bilinear resize of an RGBA image (pure TS: the same result in the browser and in tests). */
export function resizeRGBA(img: Img, w: number, h: number): Img {
  const out = new Uint8ClampedArray(w * h * 4);
  const sx = img.width / w, sy = img.height / h;
  for (let y = 0; y < h; y++) {
    const fy = (y + 0.5) * sy - 0.5, y0 = Math.max(0, Math.floor(fy)), y1 = Math.min(img.height - 1, y0 + 1), wy = Math.max(0, fy - y0);
    for (let x = 0; x < w; x++) {
      const fx = (x + 0.5) * sx - 0.5, x0 = Math.max(0, Math.floor(fx)), x1 = Math.min(img.width - 1, x0 + 1), wx = Math.max(0, fx - x0);
      const a = (y0 * img.width + x0) * 4, b = (y0 * img.width + x1) * 4, c = (y1 * img.width + x0) * 4, d = (y1 * img.width + x1) * 4;
      const o = (y * w + x) * 4;
      for (let k = 0; k < 4; k++) out[o + k] = (img.data[a + k] * (1 - wx) + img.data[b + k] * wx) * (1 - wy) + (img.data[c + k] * (1 - wx) + img.data[d + k] * wx) * wy;
    }
  }
  return { width: w, height: h, data: out };
}

function speedStage(inp: PipelineInput, fit: MatFit | null): Stage<SpeedData> {
  const s = inp.settings;
  const club = clubById(s.club);
  const cal = s.calibration[s.club] ?? 1;
  const none: SpeedData = { frames: [], corners: null, sightings: [], diff: null, choice: null, calibration: cal, clubMps: 0 };
  if (!inp.shot) return { id: 'speed', n: 7, title: STAGE_TITLES.speed, status: 'idle', reason: 'no swing yet', metrics: [], data: none };
  const sh = inp.shot, t = sh.timing;
  const frames = sh.speedFrames;
  let corners: Pt[] | null = null;
  let gray: GrayFrame[] = [];
  let before: Uint8Array | null = null;
  if (fit && frames.length >= 2) {
    const rw = frames[0].image.width, rh = frames[0].image.height;
    const k = rw / sh.before.width;
    corners = fit.corners.map((p) => ({ x: p.x * k, y: p.y * k }));
    gray = frames.map((f) => ({ t: f.t, gray: toGray(f.image), width: rw, height: rh }));
    before = toGray(resizeRGBA(sh.before, rw, rh));
  }
  const choice = chooseSpeed(club, gray, before, corners, fit, t.impactT, t.handSpeedPeak, s.heightCm);
  const clubMps = choice.speedMps * cal;
  // sightings back to pixels, and the difference mask at the frame nearest impact
  const sightings: SpeedData['sightings'] = [];
  let diff: SpeedData['diff'] = null;
  if (fit && corners && before && gray.length) {
    const k = frames[0].image.width / sh.before.width;
    for (const p of choice.clubhead?.points ?? []) {
      const q = applyH(fit.matToImage, p.cm);
      sightings.push({ t: p.t, px: { x: q.x * k, y: q.y * k } });
    }
    const near = gray.reduce((a, g) => (Math.abs(g.t - t.impactT) < Math.abs(a.t - t.impactT) ? g : a), gray[0]);
    const ys = corners.map((p) => p.y);
    const matH = Math.max(...ys) - Math.min(...ys);
    const y0 = Math.max(0, Math.floor(Math.min(...ys) - 0.15 * matH)), y1 = Math.min(near.height - 1, Math.ceil(Math.max(...ys)));
    const mask = new Uint8Array(near.width * near.height);
    for (let y = y0; y <= y1; y++) for (let x = 0; x < near.width; x++) { const i = y * near.width + x; if (before[i] - near.gray[i] > 50) mask[i] = 255; }
    diff = { t: near.t, mask, width: near.width, height: near.height, y0, y1 };
  }
  const n = choice.clubhead?.sightings ?? 0;
  const ringMmPerPx = fit && frames.length ? 10 / (fit.pxPerCm * (frames[0].image.width / sh.before.width)) : 0;
  const metrics: Metric[] = [
    { label: 'Impact frames', value: `${frames.length} within ±0.15 s of impact` },
    { label: 'Clubhead sightings', value: `${n}${choice.clubhead?.speedMps != null ? ` → ${f1(choice.clubhead.speedMps)} m/s` : ''}`, est: true },
    { label: 'Wrist fallback', value: choice.wristMps !== null ? `${f1(choice.wristMps)} m/s (hands ${f1(t.handSpeedPeak)} torso/s × ${(cmPerTorso(s.heightCm) / 100).toFixed(2)} m × 4.0)` : '—', est: true },
    { label: 'Scale used', value: ringMmPerPx ? `${ringMmPerPx.toFixed(1)} mm per px at ${frames[0].image.width} px` : '—' },
    { label: 'Calibration', value: `× ${cal.toFixed(2)} (${club.id})` },
    { label: 'Club speed', value: `${f1(clubMps)} m/s (${f0(clubMps * MPS_MPH)} mph) from the ${choice.source}`, est: true },
  ];
  const status: Status = choice.source === 'clubhead' ? 'green' : 'amber';
  const reason =
    choice.source === 'clubhead' ? `clubhead tracked (${n} sightings): ${f1(clubMps)} m/s`
    : choice.source === 'wrist' ? `clubhead not tracked (${n} sightings${fit ? '' : ', no mat fit'}): wrist estimate ${f1(clubMps)} m/s`
    : `no usable estimate: the ${club.id} default ${f1(clubMps)} m/s`;
  return { id: 'speed', n: 7, title: STAGE_TITLES.speed, status, reason, metrics, data: { frames, corners, sightings, diff, choice, calibration: cal, clubMps } };
}

// ------------------------------------------------------------------------------------------ 8
export type LaunchData = { estimate: LaunchEstimate | null; pathDeg: number; faceDeg: number; spinLoftDeg: number };

function launchStage(inp: PipelineInput, divot: DivotResult | null, clubMps: number): Stage<LaunchData> {
  const s = inp.settings;
  const club = clubById(s.club);
  if (!inp.shot) return { id: 'launch', n: 8, title: STAGE_TITLES.launch, status: 'idle', reason: 'no swing yet', metrics: [], data: { estimate: null, pathDeg: 0, faceDeg: 0, spinLoftDeg: 0 } };
  const strikeIn: StrikeInput = divot ? { found: divot.found, lowPointCm: divot.lowPointCm, pathDeg: divot.pathDeg, faceDeg: divot.faceDeg } : null;
  const le = estimateLaunch(club, clubMps, strikeIn, s.handedness);
  const path = divot?.found ? divot.pathDeg ?? 0 : 0;
  const face = divot?.found ? divot.faceDeg ?? path : path;
  const spinLoft = Math.max(6, club.launchDeg + 4);
  const L = le.launch;
  const metrics: Metric[] = [
    { label: 'Ball speed', value: `${f1(L.ballSpeedMps)} m/s = club ${f1(clubMps)} × smash ${le.smash.toFixed(2)} (${club.id} ${club.smash.toFixed(2)}${le.strike !== 'pure' && le.strike !== 'unknown' ? `, ${le.strike}` : ''})`, est: true },
    { label: 'VLA', value: `${f1(L.vlaDeg)}° (${club.id} launch ${f1(club.launchDeg)}°${Math.abs(L.vlaDeg - club.launchDeg) > 0.05 ? `, ${le.strike} strike` : ''})`, est: true },
    { label: 'HLA', value: `${sgn(L.hlaDeg)}° = 0.75 × face ${sgn(face)}° + 0.25 × path ${sgn(path)}°`, est: true },
    { label: 'Spin axis', value: `${sgn(L.spinAxisDeg)}° = atan(tan(face − path) / tan(spin loft ${f0(spinLoft)}°))`, est: true },
    { label: 'Spin', value: `${f0(L.spinRpm)} rpm = ${club.id} ${f0(club.spinRpm)} rpm × ball speed / tour ball speed`, est: true },
    { label: 'Strike / shape', value: `${le.strike} · ${le.shape}` },
  ];
  const found = !!divot?.found;
  return {
    id: 'launch', n: 8, title: STAGE_TITLES.launch,
    status: found ? 'green' : 'amber',
    reason: found ? `${f1(L.ballSpeedMps)} m/s at ${f1(L.vlaDeg)}°, ${le.strike} strike, ${le.shape}` : 'no divot: path and face assumed square',
    metrics, data: { estimate: le, pathDeg: path, faceDeg: face, spinLoftDeg: spinLoft },
  };
}

// ------------------------------------------------------------------------------------------ 9
export type FlightData = { flight: Flight | null; arrows: { t: number; p: { x: number; y: number; z: number }; f: Forces }[] };

function flightStage(inp: PipelineInput, le: LaunchEstimate | null): Stage<FlightData> {
  if (!inp.shot || !le) return { id: 'flight', n: 9, title: STAGE_TITLES.flight, status: 'idle', reason: 'no swing yet', metrics: [], data: { flight: null, arrows: [] } };
  const fl = simulate(le.launch);
  const pts = fl.points;
  const arrows: FlightData['arrows'] = [];
  for (const frac of [0.05, 0.3, 0.5, 0.7, 0.9]) {
    const i = Math.max(1, Math.min(pts.length - 2, Math.round(frac * (pts.length - 1))));
    const a = pts[i - 1], b = pts[i + 1];
    const dt = b.t - a.t || 1e-3;
    const v = { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt, z: (b.z - a.z) / dt };
    arrows.push({ t: pts[i].t, p: pts[i], f: forcesAt(le.launch, pts[i].t, v) });
  }
  const u = inp.settings.units;
  const metrics: Metric[] = [
    { label: 'Carry', value: dist(fl.carryM, u), est: true },
    { label: 'Offline', value: offline(fl.offlineM, u), est: true },
    { label: 'Apex', value: `${f1(fl.apexM)} m`, est: true },
    { label: 'Flight time', value: `${f1(fl.flightS)} s` },
    { label: 'Landing angle', value: `${f0(fl.landingAngleDeg)}°` },
    { label: 'Integrator', value: `RK4, dt 10 ms, ${pts.length} steps; gravity, drag, Magnus lift` },
  ];
  const ok = fl.carryM > 1;
  return {
    id: 'flight', n: 9, title: STAGE_TITLES.flight,
    status: ok ? 'green' : 'red',
    reason: ok ? `carry ${dist(fl.carryM, u)}, ${offline(fl.offlineM, u)}, apex ${f0(fl.apexM)} m` : 'the ball does not fly: check the speed stage',
    metrics, data: { flight: fl, arrows },
  };
}

/** All nine stages, in order. */
export function runStages(inp: PipelineInput, cv: CV | null): Stage[] {
  const cam = cameraStage(inp);
  const pose = poseStage(inp);
  const swing = swingStage(inp);
  const ring = ringStage(inp);
  const mat = matStage(inp, cv);
  const divot = divotStage(inp, cv, mat.data.fit);
  const speed = speedStage(inp, mat.data.fit);
  const launch = launchStage(inp, divot.data.result, speed.data.clubMps);
  const flight = flightStage(inp, launch.data.estimate);
  return [cam, pose, swing, ring, mat, divot, speed, launch, flight];
}

/** The first stage that is red (where the pipeline breaks), or null. */
export const firstRed = (stages: Stage[]) => stages.find((s) => s.status === 'red') ?? null;
