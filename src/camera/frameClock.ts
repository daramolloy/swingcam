// Decides which video callbacks are new camera frames, which timestamp they get, and what the
// probe should say when frames stop. Pure logic (no DOM), so it runs in unit tests.
//
// Two sources of frame callbacks:
//  - 'rvfc': requestVideoFrameCallback (Chrome, Safari 15.4+); one call per presented frame.
//  - 'currentTime': requestAnimationFrame polling where rVFC is missing or never fires; a new
//    frame is a new value of the frame key (the decoded-frame counter, else video.currentTime;
//    see frameKey in engine.ts).
// The measured fps always uses the wall clock (performance.now()) of the callbacks, never the
// frame metadata, so a captureTime in another time base cannot freeze or distort the counter.
import { FpsMeter } from './fpsMeter.ts';

export type FrameSource = 'rvfc' | 'currentTime';
export type VideoState = 'ok' | 'video paused' | 'no frames yet' | 'no new frames';

/** A captureTime is used only if it is in the performance.now() time base (within this of now). */
const CAPTURE_TOLERANCE_MS = 1000;
/** No new frame for this long counts as stalled. */
export const STALL_MS = 1000;

export class FrameClock {
  source: FrameSource;
  frames = 0;
  private meter = new FpsMeter(1);
  private lastMedia = NaN;
  private lastNewMs = -1;
  /** end of the last frame callback (processing a frame can block for a long time: pose warm-up) */
  private lastDoneMs = -1;
  private lastT = -Infinity;
  /** watchdog: last currentTime it saw, and when it changed */
  private wdTime = NaN;
  private wdChangedMs = -1;

  constructor(hasRvfc: boolean) {
    this.source = hasRvfc ? 'rvfc' : 'currentTime';
  }

  /**
   * A callback at wall time nowMs for media time mediaTime (rVFC metadata or video.currentTime).
   * Returns the timestamp to process the frame at (ms, performance time base), or null if it is
   * not a new frame.
   */
  frame(nowMs: number, mediaTime: number, captureTime?: number): number | null {
    if (mediaTime === this.lastMedia) return null;
    this.lastMedia = mediaTime;
    this.frames++;
    this.lastNewMs = nowMs;
    this.meter.tick(nowMs);
    let t = captureTime !== undefined && Number.isFinite(captureTime) && Math.abs(captureTime - nowMs) < CAPTURE_TOLERANCE_MS ? captureTime : nowMs;
    // strictly increasing (the swing state machine differentiates)
    if (t <= this.lastT) t = this.lastT + 0.001;
    this.lastT = t;
    return t;
  }

  /** The frame callback finished at wall time nowMs (called whether or not it was a new frame). */
  done(nowMs: number) {
    this.lastDoneMs = nowMs;
  }

  /** Measured camera fps at wall time nowMs; 0 once frames have stalled. */
  fps(nowMs: number): number {
    if (this.lastNewMs < 0 || nowMs - this.lastNewMs > STALL_MS) return 0;
    return this.meter.fps;
  }

  state(nowMs: number, paused: boolean): VideoState {
    if (paused) return 'video paused';
    if (this.lastNewMs < 0) return 'no frames yet';
    if (nowMs - this.lastNewMs > STALL_MS) return 'no new frames';
    return 'ok';
  }

  /**
   * Watchdog tick (every ~500 ms, independent of frame callbacks). Returns true when the clock
   * should switch from rVFC to polling: rVFC has delivered nothing for STALL_MS while the frame
   * key keeps moving (frames are decoded but the callback never fires).
   */
  watchdog(nowMs: number, currentTime: number): boolean {
    if (currentTime !== this.wdTime) {
      // the first sighting is not movement
      if (!Number.isNaN(this.wdTime)) this.wdChangedMs = nowMs;
      this.wdTime = currentTime;
    }
    if (this.source !== 'rvfc') return false;
    const last = Math.max(this.lastNewMs, this.lastDoneMs);
    const since = last < 0 ? Infinity : nowMs - last;
    const moving = this.wdChangedMs >= 0 && nowMs - this.wdChangedMs < STALL_MS;
    if (since > STALL_MS && moving) {
      this.source = 'currentTime';
      return true;
    }
    return false;
  }
}
