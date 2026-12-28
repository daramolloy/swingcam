// Regression harness: every session file in tests/regression/ ('swingcam-session/1') is run
// through the full analysis (pose filter, swing machine, robust mat fit, custom mat, divot,
// streak or wrist clubhead speed, launch and flight) and its outputs are compared with the
// file's expected values within their tolerances.
//
// Synthetic cases carry a generator recipe (scripts/make-regression-cases.ts writes them, with
// expected values from the generator's ground truth); recorded sessions carry their stills and
// frames as PNG. To add a real session: export it from the app, add an "expected" block
// (value + tol, equals, or min/max per output key, see summarize() in src/diag/sessionFile.ts)
// and drop the file in tests/regression/.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { analyzeSession, type SessionData } from '../../src/engine/analyze.ts';
import { compare, fromSessionFile, packLandmarks, SESSION_FORMAT, summarize, toSessionFile, unpackLandmarks, type SessionFileV1 } from '../../src/diag/sessionFile.ts';
import { liveMats, type CV } from '../../src/vision/cv.ts';
import { getCv } from '../helpers/cv.ts';
import { pngCodec } from '../helpers/png.ts';
import { synthesize, type Recipe } from '../helpers/sessionSynth.ts';

const DIR = join(import.meta.dirname, '..', 'regression');
const files = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();

let cv: CV;
beforeAll(async () => {
  cv = await getCv();
});

function load(file: string): { f: SessionFileV1; data: SessionData } {
  const f = JSON.parse(readFileSync(join(DIR, file), 'utf8')) as SessionFileV1;
  const data = f.synthetic && !f.frames ? synthesize(f.synthetic as Recipe) : fromSessionFile(f, pngCodec);
  return { f, data };
}

describe('regression harness (tests/regression)', () => {
  it('has at least 12 cases, all in the session format with expected values', () => {
    expect(files.length).toBeGreaterThanOrEqual(12);
    for (const file of files) {
      const f = JSON.parse(readFileSync(join(DIR, file), 'utf8')) as SessionFileV1;
      expect(f.format, file).toBe(SESSION_FORMAT);
      expect(Object.keys(f.expected ?? {}).length, `${file} expected values`).toBeGreaterThan(5);
    }
  });

  for (const file of files)
    it(file, () => {
      const { f, data } = load(file);
      const live = liveMats();
      const a = analyzeSession(cv, data);
      expect(liveMats(), 'every cv.Mat deleted').toBe(live);
      const summary = summarize(a);
      const checks = compare(summary, f.expected!);
      const bad = checks.filter((c) => !c.ok);
      console.log(`${file}: ${checks.length - bad.length}/${checks.length} ok; club ${summary.clubSpeedMps} m/s (${summary.speedMethod}), tempo ${summary.tempo}, low point ${summary.lowPointCm}, path ${summary.pathDeg}, carry ${summary.carryM} m`);
      expect(bad.map((c) => c.msg)).toEqual([]);
    });
});

describe('session file format', () => {
  it('round-trips stills, frames and landmarks through the file (PNG lossless, landmarks to 1e-3)', () => {
    const d = synthesize({ width: 160, height: 90, frameWidth: 96, fps: 30, divot: null, sweep: null, swing: { tEnd: 3.6 } });
    const file = JSON.parse(JSON.stringify(toSessionFile(d, pngCodec, { analysis: { tempo: 3 } }))) as SessionFileV1;
    expect(file.format).toBe(SESSION_FORMAT);
    const back = fromSessionFile(file, pngCodec);
    expect(back.stills.before!.image.data).toEqual(d.stills.before!.image.data);
    expect(back.frames.length).toBe(d.frames.length);
    const i = back.frames.findIndex((x) => x.image);
    expect(back.frames[i].image!.data).toEqual(d.frames[i].image!.data);
    const lm = back.frames[5].landmarks!, lm0 = d.frames[5].landmarks!;
    expect(Math.max(...lm.map((p, k) => Math.abs(p.x - lm0[k].x)))).toBeLessThan(6e-4);
    expect(unpackLandmarks(packLandmarks(null))).toBeNull();
  });

  it('rejects a file that is not a session', () => {
    expect(() => fromSessionFile({ format: 'swingcam-diagnostics/1' } as unknown as SessionFileV1, pngCodec)).toThrow(/not a session/);
  });

  it('compare() checks tolerances, equality and ranges, and fails on missing outputs', () => {
    const r = compare({ a: 1.05, b: 'mat', c: 7, d: null }, { a: { value: 1, tol: 0.1 }, b: { equals: 'mat' }, c: { min: 8 }, d: { equals: null }, e: { value: 0, tol: 1 } });
    expect(r.map((x) => x.ok)).toEqual([true, true, false, true, false]);
  });
});
