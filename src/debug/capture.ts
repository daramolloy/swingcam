// Building Pipeline snapshots in the browser: from the live camera, from the last swing, and from
// a diagnostics file (its optional "pipeline" key, written by serializeInput below). Only called
// while the Pipeline view is open or when diagnostics are saved: never from the frame loop.
import type { Engine } from '../engine/engine.ts';
import type { SwingSession } from '../engine/session.ts';
import type { Shot } from '../engine/shotPipeline.ts';
import type { Landmark } from '../pose/pose.ts';
import type { Settings } from '../store/settings.ts';
import { APP_VERSION } from '../version.ts';
import { readZip } from '../diag/zip.ts';
import type { Img, PipelineInput } from './pipeline.ts';

export function canvasToImg(c: HTMLCanvasElement): Img {
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);
  return { width: d.width, height: d.height, data: d.data };
}

const lmsFromSlot = (a: Float32Array): Landmark[] =>
  Array.from({ length: 33 }, (_, i) => ({ x: a[i * 3], y: a[i * 3 + 1], z: 0, visibility: a[i * 3 + 2] }));

type Ctx = { engine: Engine; session: SwingSession; video: HTMLVideoElement; settings: Settings; shot: Shot | null; track: MediaStreamTrack | null };

function cameraPart(c: Ctx, frame: Img | null): PipelineInput['camera'] {
  const d = c.engine.debug;
  return {
    width: d.camera.width || c.video.videoWidth,
    height: d.camera.height || c.video.videoHeight,
    fps: d.camera.fps,
    askedFps: Math.round(c.engine.settingsFps) || 0,
    clip: c.engine.stepFps > 0,
    frames: d.video.frames || d.camera.frames,
    lastFrameAgeMs: d.video.lastFrameAgeMs,
    readyState: d.video.readyState,
    paused: d.video.paused,
    rvfc: d.video.rvfc,
    state: d.video.state,
    frameSource: d.video.source,
    trackSettings: (c.track?.getSettings() as Record<string, unknown> | undefined) ?? null,
    frame,
    consumed: { frames: d.camera.frames, fps: d.camera.consumedFps, lastFrameAgeMs: d.camera.lastFrameAtMs === null ? null : performance.now() - d.camera.lastFrameAtMs },
    lastError: d.errors[d.errors.length - 1] ?? '',
  };
}

function posePart(c: Ctx, landmarks: Landmark[] | null, image: Img | null): PipelineInput['pose'] {
  const p = c.engine.debug.pose;
  return { landmarks, image, delegate: p.delegate, steadyMs: p.ms, warmupMs: p.warmupMs, summary: p.summary, frames: p.frames, detected: p.detected, error: p.error, failures: p.failures, recovery: [...p.recovery] };
}

/** Stages 3, 4 and 6-9 from a captured shot. Ring frames: all within 0.15 s of impact (the speed
 *  stage needs them exactly), every third one elsewhere (the filmstrip). */
function shotParts(shot: Shot): Pick<PipelineInput, 'swing' | 'ring' | 'shot'> {
  const c = shot.capture;
  const items = c.replay.ring.items();
  const impactT = c.timing.impactT;
  const frames: { t: number; image: Img }[] = [];
  items.forEach((it, i) => {
    if (Math.abs(it.t - impactT) < 0.15 || i % 3 === 0 || i === items.length - 1) frames.push({ t: it.t, image: canvasToImg(it.slot.canvas) });
  });
  const afterT = c.after?.t ?? null;
  return {
    swing: { trace: c.trace, events: c.events.map((e) => ({ type: e.type, t: e.t })), timing: c.timing, state: 'IDLE' },
    ring: { frames, count: items.length, spanS: items.length > 1 ? items[items.length - 1].t - items[0].t : 0, beforeT: c.before?.t ?? null, afterT, impactT },
    shot: c.before && c.after ? { before: c.before.image, after: c.after.image, speedFrames: frames.filter((f) => Math.abs(f.t - impactT) < 0.15), timing: c.timing } : null,
  };
}

export function liveInput(c: Ctx): PipelineInput {
  const v = c.video;
  const frame = v.videoWidth ? c.session.still(v, performance.now() / 1000).image : null;
  const img = frame ? { width: frame.width, height: frame.height, data: frame.data } : null;
  const base = {
    source: 'live' as const,
    label: c.shot ? `Live camera · stages 3–9 from shot ${c.shot.n}` : 'Live camera',
    version: APP_VERSION,
    settings: c.settings,
    camera: cameraPart(c, img),
    pose: posePart(c, c.engine.lastLandmarks, img),
    matFrame: img,
  };
  if (c.shot) return { ...base, ...shotParts(c.shot) };
  return { ...base, swing: { trace: c.session.trace(), events: c.session.events.slice(-12).map((e) => ({ type: e.type, t: e.t })), timing: null, state: c.engine.debug.state }, ring: null, shot: null };
}

export function swingInput(c: Ctx & { shot: Shot }): PipelineInput {
  const cap = c.shot.capture;
  const before = cap.before?.image ?? null;
  const img = before ? { width: before.width, height: before.height, data: before.data } : null;
  // the pose at the 'before' frame (takeaway), from the ring slot nearest it
  const near = cap.before ? cap.replay.ring.nearest(cap.before.t) : null;
  const lms = near?.slot.has ? lmsFromSlot(near.slot.lms) : cap.timing.addressLandmarks.map((l) => ({ x: l.x, y: l.y, z: 0, visibility: l.visibility ?? 1 }));
  const cam = cameraPart(c, img);
  cam.fps = cap.fps || cam.fps;
  cam.lastFrameAgeMs = null;
  if (cam.consumed) cam.consumed = { ...cam.consumed, fps: cap.fps || cam.consumed.fps, lastFrameAgeMs: null };
  return {
    source: 'swing',
    label: `Last swing · shot ${c.shot.n}`,
    version: APP_VERSION,
    settings: c.settings,
    camera: cam,
    pose: posePart(c, lms, img),
    matFrame: img,
    ...shotParts(c.shot),
  };
}

// ------------------------------------------------------------------ to and from a diagnostics zip

type Ref = { $image: string };
/** Replace every image in the snapshot with a file reference; returns the JSON and the files. */
export function serializeInput(inp: PipelineInput): { json: unknown; images: { name: string; img: Img; type: 'image/png' | 'image/jpeg' }[] } {
  const names = new Map<Img, string>();
  const images: { name: string; img: Img; type: 'image/png' | 'image/jpeg' }[] = [];
  const ref = (img: Img, name: string, type: 'image/png' | 'image/jpeg' = 'image/png'): Ref => {
    let n = names.get(img);
    if (!n) {
      n = `pipeline/${name}`;
      names.set(img, n);
      images.push({ name: n, img, type });
    }
    return { $image: n };
  };
  const pad = (i: number) => String(i).padStart(3, '0');
  const speedSet = new Set(inp.shot?.speedFrames.map((f) => f.image));
  const json = {
    ...inp,
    camera: { ...inp.camera, frame: inp.camera.frame && ref(inp.camera.frame, 'camera.png') },
    pose: { ...inp.pose, image: inp.pose.image && ref(inp.pose.image, 'pose.png') },
    matFrame: inp.matFrame && ref(inp.matFrame, 'mat.png'),
    shot: inp.shot && {
      ...inp.shot,
      before: ref(inp.shot.before, 'before.png'),
      after: ref(inp.shot.after, 'after.png'),
      speedFrames: inp.shot.speedFrames.map((f, i) => ({ t: f.t, image: ref(f.image, `speed-${pad(i)}.png`) })),
    },
    // ring frames that are also speed frames stay PNG (exact); the rest are JPEG thumbnails
    ring: inp.ring && { ...inp.ring, frames: inp.ring.frames.map((f, i) => ({ t: f.t, image: speedSet.has(f.image) ? ref(f.image, '') : ref(f.image, `ring-${pad(i)}.jpg`, 'image/jpeg') })) },
  };
  return { json, images };
}

async function decode(bytes: Uint8Array, type: string): Promise<Img> {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type }));
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  return canvasToImg(c);
}

async function revive(x: unknown, files: Map<string, Uint8Array>, cache: Map<string, Promise<Img>>): Promise<unknown> {
  if (Array.isArray(x)) return Promise.all(x.map((v) => revive(v, files, cache)));
  if (x && typeof x === 'object') {
    if ('$image' in x) {
      const name = (x as Ref).$image;
      const bytes = files.get(name);
      if (!bytes) throw new Error(`diagnostics file is missing ${name}`);
      if (!cache.has(name)) cache.set(name, decode(bytes, name.endsWith('.jpg') ? 'image/jpeg' : 'image/png'));
      return cache.get(name)!;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) out[k] = await revive(v, files, cache);
    return out;
  }
  return x;
}

/** Load a diagnostics zip (FIX2 format) as a Pipeline snapshot. Files with a "pipeline" key
 *  (saved after this version) replay every stage; older ones give the camera and mat stages. */
export async function inputFromDiagnostics(file: File | Blob, name = 'diagnostics'): Promise<PipelineInput> {
  const files = readZip(new Uint8Array(await file.arrayBuffer()));
  const raw = files.get('diagnostics.json');
  if (!raw) throw new Error('not a swingcam diagnostics file (no diagnostics.json)');
  const j = JSON.parse(new TextDecoder().decode(raw));
  if (j.format !== 'swingcam-diagnostics/1') throw new Error(`unknown diagnostics format ${j.format}`);
  const cache = new Map<string, Promise<Img>>();
  if (j.pipeline) {
    const inp = (await revive(j.pipeline, files, cache)) as PipelineInput;
    return { ...inp, source: 'file', label: `${name} · ${inp.label}` };
  }
  // an older file: the frame, the camera numbers and the settings
  const frame = files.has('frame.png') ? await decode(files.get('frame.png')!, 'image/png') : null;
  const e = j.engine ?? {};
  return {
    source: 'file',
    label: `${name} · camera and mat only (saved before the Pipeline view)`,
    version: j.version,
    settings: j.settings,
    camera: {
      width: e.camera?.width ?? frame?.width ?? 0, height: e.camera?.height ?? frame?.height ?? 0, fps: e.camera?.fps ?? 0,
      askedFps: e.camera?.settingsFps ?? 0, clip: false, frames: e.video?.frames ?? e.camera?.frames ?? 0,
      lastFrameAgeMs: e.video?.lastFrameAgeMs ?? null, readyState: e.video?.readyState ?? 0, paused: !!e.video?.paused,
      rvfc: !!e.video?.rvfc, state: e.video?.state ?? '', frameSource: e.video?.source ?? '', trackSettings: j.camera?.settings ?? null, frame,
    },
    pose: { landmarks: null, image: null, delegate: e.pose?.delegate ?? '', steadyMs: e.pose?.ms ?? 0, warmupMs: e.pose?.warmupMs ?? 0, summary: e.pose?.summary ?? '', frames: e.pose?.frames ?? 0, detected: e.pose?.detected ?? 0 },
    swing: { trace: [], events: [], timing: null, state: e.state ?? '' },
    ring: null,
    matFrame: frame,
    shot: null,
  };
}
