// The one-shot pipeline, run once after FOLLOW_THROUGH: the shot's inputs from the capture (stills,
// replay frames around impact) into the pure analysis (src/engine/analyze.ts): divot, clubhead speed
// (streak on the mat scale, head track, wrists), launch and flight; no-mat mode when chosen or when
// the mat is not found.
import type { ShotModel } from '../core/shot.ts';
import { toGray, type GrayFrame } from '../core/speed.ts';
import { analyzeShot, type Analysis } from './analyze.ts';
import type { Settings } from '../store/settings.ts';
import type { DivotResult } from '../vision/divot.ts';
import type { MatController } from './matController.ts';
import type { ShotCapture } from './session.ts';

export type Shot = {
  n: number;
  at: number;
  capture: ShotCapture;
  tempo: number;
  backswingS: number;
  downswingS: number;
  swayHeadCm: number;
  swayHipCm: number;
  divot: DivotResult | null;
  ballLineCm: number;
  model: ShotModel;
  speedSightings: number;
  handedness: 'right' | 'left';
  /** everything the analysis found, with its mode (mat / no mat), speed method and badges */
  analysis: Analysis;
};

function grayOfCanvas(c: HTMLCanvasElement): Uint8Array {
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const d = ctx.getImageData(0, 0, c.width, c.height);
  return toGray(d);
}

function downscaledGray(img: ImageData, w: number, h: number): Uint8Array {
  const full = document.createElement('canvas');
  full.width = img.width;
  full.height = img.height;
  full.getContext('2d')!.putImageData(img, 0, 0);
  const small = document.createElement('canvas');
  small.width = w;
  small.height = h;
  small.getContext('2d')!.drawImage(full, 0, 0, w, h);
  return grayOfCanvas(small);
}

export function processShot(n: number, c: ShotCapture, mat: MatController, s: Settings): Shot {
  // replay frames (downscaled) around impact, in grey, and the before still at their size
  const fit = mat.enabled ? mat.status.fit : null;
  const items = c.replay.ring.items().filter((x) => Math.abs(x.t - c.timing.impactT) < 0.15);
  let frames: GrayFrame[] = [];
  let beforeSmall: Uint8Array | null = null;
  let frameScale = 1;
  if (fit && c.before && items.length >= 2) {
    const rw = items[0].slot.canvas.width, rh = items[0].slot.canvas.height;
    frameScale = rw / c.before.image.width;
    frames = items.map((x) => ({ t: x.t, gray: grayOfCanvas(x.slot.canvas), width: rw, height: rh }));
    beforeSmall = downscaledGray(c.before.image, rw, rh);
  }
  const analysis = analyzeShot(
    mat.cv,
    { timing: c.timing, fit, before: c.before?.image ?? null, after: c.after?.image ?? null, frames, beforeSmall, frameScale, customMat: mat.customMat },
    {
      handedness: s.handedness,
      heightCm: s.heightCm,
      club: s.club,
      ballLineCm: s.ballLineCm,
      matWidthCm: s.matWidthCm,
      matDepthCm: s.matDepthCm,
      matMode: s.matMode ?? 'mat',
      calibration: s.calibration[s.club] ?? 1,
      exposureS: s.exposureS ?? null,
    },
  );
  return {
    n,
    at: Date.now(),
    capture: c,
    tempo: analysis.tempo,
    backswingS: analysis.backswingS,
    downswingS: analysis.downswingS,
    swayHeadCm: analysis.swayHeadCm,
    swayHipCm: analysis.swayHipCm,
    divot: analysis.divot,
    ballLineCm: s.ballLineCm,
    model: analysis.model,
    speedSightings: frames.length,
    handedness: s.handedness,
    analysis,
  };
}
