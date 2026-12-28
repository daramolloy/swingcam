// Session file: one swing as the device saw it (frames plus analysis), for the regression
// harness. Like the FIX2 diagnostics export it is self-describing JSON with images as PNG;
// unlike it, it holds a whole swing: the landmark track (raw, before the pose filter), the
// before and after stills at full resolution, the replay frames around impact, the settings,
// what the device computed, and (added by whoever turns it into a test) the expected values.
//
// Format 'swingcam-session/1' (one .json file; drop it in tests/regression/ to make it a test):
//   format, createdAt, version, source ('device' | 'synthetic'), note
//   settings      AnalysisSettings (handedness, height, club, ball line, mat size, mat mode, ...)
//   aspect        camera width / height
//   customMat     the learned custom mat colour, or null
//   manualCorners dragged mat corners at the stills' resolution, or null (auto fit)
//   stills        { before, after }: { t, png } (base64 PNG, full resolution, unmirrored)
//   frames        [{ t, lm: [x, y, visibility] x 33 flattened, or null; png?: replay frame }]
//   analysis      flat summary the device computed (see summarize())
//   expected      { key: { value, tol } | { equals } | { min, max } } checked by the harness
//   synthetic     a generator recipe instead of stills and frames (tests/helpers/sessionSynth.ts)
//
// Pure: PNG encoding and decoding are passed in (canvas in the browser, zlib in Node).
import type { Landmark } from '../pose/pose.ts';
import type { ImageLike } from '../vision/matFit.ts';
import type { Analysis, AnalysisSettings, SessionAnalysis, SessionData } from '../engine/analyze.ts';

export const SESSION_FORMAT = 'swingcam-session/1';

export type Expect = { value: number; tol: number } | { equals: string | number | boolean | null } | { min?: number; max?: number };
export type Summary = Record<string, number | string | boolean | null>;

export type SessionFileV1 = {
  format: typeof SESSION_FORMAT;
  createdAt: string;
  version?: string;
  source: 'device' | 'synthetic';
  note?: string;
  settings: AnalysisSettings;
  aspect: number;
  customMat: SessionData['customMat'];
  manualCorners: SessionData['manualCorners'];
  stills?: { before: { t: number; png: string } | null; after: { t: number; png: string } | null };
  frames?: { t: number; lm: number[] | null; png?: string }[];
  analysis?: Summary;
  expected?: Record<string, Expect>;
  synthetic?: unknown;
};

export type PngCodec = { encode(img: ImageLike): string; decode(base64: string): ImageLike };

const r3 = (x: number) => Math.round(x * 1000) / 1000;

export function packLandmarks(lm: Landmark[] | null): number[] | null {
  if (!lm) return null;
  const out: number[] = [];
  for (const p of lm) out.push(r3(p.x), r3(p.y), r3(p.visibility));
  return out;
}

export function unpackLandmarks(a: number[] | null): Landmark[] | null {
  if (!a) return null;
  const out: Landmark[] = [];
  for (let i = 0; i + 2 < a.length; i += 3) out.push({ x: a[i], y: a[i + 1], z: 0, visibility: a[i + 2] });
  return out;
}

export function toSessionFile(d: SessionData, codec: Pick<PngCodec, 'encode'>, meta: { analysis?: Summary; version?: string; note?: string; now?: Date } = {}): SessionFileV1 {
  const still = (s: SessionData['stills']['before']) => (s ? { t: s.t, png: codec.encode(s.image) } : null);
  return {
    format: SESSION_FORMAT,
    createdAt: (meta.now ?? new Date()).toISOString(),
    version: meta.version,
    source: 'device',
    note: meta.note,
    settings: d.settings,
    aspect: d.aspect,
    customMat: d.customMat,
    manualCorners: d.manualCorners,
    stills: { before: still(d.stills.before), after: still(d.stills.after) },
    frames: d.frames.map((f) => ({ t: Math.round(f.t * 1e6) / 1e6, lm: packLandmarks(f.landmarks), ...(f.image ? { png: codec.encode(f.image) } : {}) })),
    analysis: meta.analysis,
  };
}

export function fromSessionFile(f: SessionFileV1, codec: Pick<PngCodec, 'decode'>): SessionData {
  if (f.format !== SESSION_FORMAT) throw new Error(`not a session file: ${String(f.format)}`);
  const still = (s: { t: number; png: string } | null | undefined) => (s ? { t: s.t, image: codec.decode(s.png) } : null);
  return {
    settings: f.settings,
    aspect: f.aspect,
    customMat: f.customMat ?? null,
    manualCorners: f.manualCorners ?? null,
    stills: { before: still(f.stills?.before), after: still(f.stills?.after) },
    frames: (f.frames ?? []).map((x) => ({ t: x.t, landmarks: unpackLandmarks(x.lm), ...(x.png ? { image: codec.decode(x.png) } : {}) })),
  };
}

/** The flat, comparable outputs of a session analysis (what expected values refer to). */
export function summarize(a: SessionAnalysis): Summary {
  return summarizeShot(a.shot, a.fit?.pxPerCm ?? null, a.impactFound, a.handedness.confidence > 0.5 ? a.handedness.handedness : null);
}

/** The same summary from one shot's analysis (what the device stores in a saved session). */
export function summarizeShot(s: Analysis | null, pxPerCm: number | null, impactFound = true, handedness: string | null = null): Summary {
  const r = (x: number | null | undefined, k = 100) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * k) / k);
  return {
    impactFound,
    handedness,
    matFound: pxPerCm !== null,
    pxPerCm: r(pxPerCm),
    mode: s?.mode ?? null,
    tempo: r(s?.tempo),
    backswingS: r(s?.backswingS, 1000),
    downswingS: r(s?.downswingS, 1000),
    swayHeadCm: r(s?.swayHeadCm),
    swayHipCm: r(s?.swayHipCm),
    handSpeedMps: r(s?.handSpeedMps),
    clubSpeedMps: r(s?.clubSpeedMps),
    speedSource: s?.speedSource ?? null,
    speedMethod: s?.speedMethod ?? null,
    divotFound: s?.divot?.found ?? null,
    lowPointCm: r(s?.lowPointCm),
    pathDeg: r(s?.pathDeg),
    faceDeg: r(s?.faceDeg),
    divotLengthCm: r(s?.divot?.found ? s.divot.lengthCm : null),
    carryM: r(s?.model.flight.carryM, 10),
    offlineM: r(s?.model.flight.offlineM, 10),
  };
}

export type Check = { key: string; ok: boolean; actual: Summary[string] | undefined; expected: Expect; msg: string };

/** Compare a summary with expected values (tolerances); every expected key is checked. */
export function compare(actual: Summary, expected: Record<string, Expect>): Check[] {
  return Object.entries(expected).map(([key, e]) => {
    const a = actual[key];
    let ok: boolean, msg: string;
    if ('equals' in e) {
      ok = a === e.equals;
      msg = `${key} = ${String(a)}, expected ${String(e.equals)}`;
    } else if ('value' in e) {
      ok = typeof a === 'number' && Math.abs(a - e.value) <= e.tol;
      msg = `${key} = ${String(a)}, expected ${e.value} ± ${e.tol}`;
    } else {
      ok = typeof a === 'number' && (e.min === undefined || a >= e.min) && (e.max === undefined || a <= e.max);
      msg = `${key} = ${String(a)}, expected in [${e.min ?? '-inf'}, ${e.max ?? 'inf'}]`;
    }
    return { key, ok, actual: a, expected: e, msg };
  });
}
