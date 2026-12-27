// Adaptive quality: keep up with the camera by trading pose input size, then pose rate.
// Pure logic, unit tested; the Engine feeds it one sample per pose call and asks it whether to run
// pose on each camera frame.
//
// Budget: a pose call may take up to BUDGET of the time it has, which is stride camera frames.
// Over budget (mean of the last WINDOW calls) -> one level down; under UP_FRACTION of the next
// better level's budget for UP_HOLD_MS -> one level up. COOLDOWN_MS between changes. The first
// WARMUP calls after start or reset() (delegate warm-up, shader compile) and single stalls
// (> STALL_MS) are ignored. A floor (battery saver) caps how good it may get.

export type QualityLevel = { inputMax: number; stride: number };

export const LEVELS: QualityLevel[] = [
  { inputMax: 640, stride: 1 },
  { inputMax: 512, stride: 1 },
  { inputMax: 384, stride: 1 },
  { inputMax: 384, stride: 2 },
  { inputMax: 256, stride: 2 },
  { inputMax: 256, stride: 3 },
];

const WINDOW = 10;
const WARMUP = 3;
const BUDGET = 0.9;
const UP_FRACTION = 0.45;
const UP_HOLD_MS = 3000;
const COOLDOWN_MS = 1000;
const STALL_MS = 700;

export class AdaptiveQuality {
  level: number;
  /** number of level changes so far */
  changes = 0;
  floor = 0;
  private samples: number[] = [];
  private skip = WARMUP;
  private lastChange = -Infinity;
  private goodSince = -1;
  lastMeanMs = 0;
  budgetMs = 0;

  constructor(opts: { start?: number } = {}) {
    this.level = Math.max(0, Math.min(LEVELS.length - 1, opts.start ?? 0));
  }

  get current(): QualityLevel {
    return LEVELS[this.level];
  }

  /** Run pose on camera frame number k? */
  shouldRunPose(k: number): boolean {
    return k % this.current.stride === 0;
  }

  /** Lowest level index allowed (battery saver). */
  setFloor(f: number) {
    this.floor = Math.max(0, Math.min(LEVELS.length - 1, f));
    if (this.level < this.floor) this.set(this.floor, -Infinity);
  }

  /** New delegate or model: forget the samples and skip its warm-up calls. */
  reset() {
    this.samples.length = 0;
    this.skip = WARMUP;
    this.goodSince = -1;
  }

  private set(level: number, nowMs: number) {
    this.level = level;
    this.changes++;
    this.lastChange = nowMs;
    this.samples.length = 0;
    this.goodSince = -1;
  }

  /** One pose call took poseMs at wall time nowMs, camera at fps. Returns true if the level changed. */
  record(nowMs: number, poseMs: number, fps: number): boolean {
    if (this.skip > 0) {
      this.skip--;
      return false;
    }
    if (poseMs > STALL_MS) return false;
    this.samples.push(poseMs);
    if (this.samples.length > WINDOW) this.samples.shift();
    const frameMs = 1000 / Math.max(10, Math.min(120, fps || 30));
    const mean = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
    this.lastMeanMs = mean;
    this.budgetMs = BUDGET * frameMs * this.current.stride;
    if (this.samples.length < WINDOW / 2 || nowMs - this.lastChange < COOLDOWN_MS) return false;
    if (mean > this.budgetMs) {
      if (this.level < LEVELS.length - 1) {
        this.set(this.level + 1, nowMs);
        return true;
      }
      return false;
    }
    if (this.level > this.floor) {
      const better = LEVELS[this.level - 1];
      if (mean < UP_FRACTION * BUDGET * frameMs * better.stride) {
        if (this.goodSince < 0) this.goodSince = nowMs;
        else if (nowMs - this.goodSince >= UP_HOLD_MS) {
          this.set(this.level - 1, nowMs);
          return true;
        }
      } else this.goodSince = -1;
    }
    return false;
  }
}
