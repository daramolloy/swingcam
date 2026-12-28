// The one-shot pipeline, run once after FOLLOW_THROUGH: divot, clubhead speed, launch, flight.
import { clubById } from '../core/clubs.ts';
import { cmPerTorso } from '../core/scale.ts';
import { modelShot, type ShotModel } from '../core/shot.ts';
import { toGray, type GrayFrame } from '../core/speed.ts';
import { chooseSpeed } from '../core/speedChoice.ts';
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
  const club = clubById(s.club);
  let divot: DivotResult | null = null;
  try {
    if (c.before && c.after) divot = mat.divot(c.before.image, c.after.image, s.handedness);
  } catch (e) {
    console.warn('divot analysis failed', e);
  }
  // clubhead track on the replay frames (downscaled) around impact, else the wrists, else a default
  const fit = mat.status.fit;
  const items = c.replay.ring.items().filter((x) => Math.abs(x.t - c.timing.impactT) < 0.15);
  let frames: GrayFrame[] = [];
  let before: Uint8Array | null = null;
  let corners = null;
  if (fit && c.before && items.length >= 2) {
    const rw = items[0].slot.canvas.width, rh = items[0].slot.canvas.height;
    const k = rw / c.before.image.width;
    frames = items.map((x) => ({ t: x.t, gray: grayOfCanvas(x.slot.canvas), width: rw, height: rh }));
    before = downscaledGray(c.before.image, rw, rh);
    corners = fit.corners.map((p) => ({ x: p.x * k, y: p.y * k }));
  }
  const ch = chooseSpeed(club, frames, before, corners, fit, c.timing.impactT, c.timing.handSpeedPeak, s.heightCm);
  const sightings = ch.clubhead?.sightings ?? 0;
  const model = modelShot(club, ch.speedMps, ch.source, s.calibration[s.club] ?? 1, divot, s.handedness);
  const k = cmPerTorso(s.heightCm);
  return {
    n,
    at: Date.now(),
    capture: c,
    tempo: c.timing.tempo,
    backswingS: c.timing.backswingS,
    downswingS: c.timing.downswingS,
    swayHeadCm: c.timing.swayHead * k,
    swayHipCm: c.timing.swayHip * k,
    divot,
    ballLineCm: s.ballLineCm,
    model,
    speedSightings: sightings,
    handedness: s.handedness,
  };
}
