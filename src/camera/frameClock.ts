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

export type FrameSource = 'rvfc' | 'currentTime' | 'timer';
export type VideoState = 'ok' | 'video paused' | 'no frames yet' | 'no new frames';

/** A captureTime is used only if it is in the performance.now() time base (within this of now). */
const CAPTURE_TOLERANCE_MS = 1000;
/** No new frame for this long counts as stalled. */
export const STALL_MS = 1000;
/** Polling saw nothing for this long while the video claims to play: use the timer. */
export const TIMER_AFTER_MS = 2000;
export const TIMER_FPS = 30;

export class FrameClock {
  source: FrameSource;
  frames = 0;
  private meter = new FpsMeter(1);
  private lastMedia = NaN;
  private lastNewMs = -1;
  /** end of the last frame callback (processing a frame can block for a long time: pose warm-up) */
  private lastDoneMs = -1;
  private lastT = -Infinity;
  /** callbacks since the last new frame that brought nothing new, and when the latest came */
  private repeats = 0;
  private lastRepeatMs = -1;
  /** watchdog: last currentTime it saw, and when it changed */
  private wdTime = NaN;
  private wdChangedMs = -1;
  private wdStartMs = -1;

  constructor(hasRvfc: boolean) {
    this.source = hasRvfc ? 'rvfc' : 'currentTime';
  }

  /**
   * A callback at wall time nowMs for media time mediaTime (rVFC metadata or video.currentTime).
   * Returns the timestamp to process the frame at (ms, performance time base), or null if it is
   * not a new frame.
   */
  frame(nowMs: number, mediaTime: number, captureTime?: number): number | null {
    if (mediaTime === this.lastMedia) {
      this.repeats++;
      this.lastRepeatMs = nowMs;
      return null;
    }
    this.repeats = 0;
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

  /** ms since the last new frame, or null before the first. */
  lastFrameAgeMs(nowMs: number): number | null {
    return this.lastNewMs < 0 ? null : nowMs - this.lastNewMs;
  }

  /** Frame key in timer mode: one frame per 1/TIMER_FPS s slot. */
  timerKey(nowMs: number): number {
    return Math.floor(nowMs / (1000 / TIMER_FPS));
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
   * key keeps moving (frames are decoded but the callback never fires). Also returns true when
   * polling should give way to the timer: nothing has moved for TIMER_AFTER_MS although the
   * video reports it is playing with data (the timer then processes whatever the element shows).
   * And from rVFC straight to the timer when rVFC is silent for TIMER_AFTER_MS, the frame key
   * does not move, and the video plays with data (iOS MediaStream after the first frame).
   */
  watchdog(nowMs: number, currentTime: number, video: { playing: boolean } = { playing: false }): boolean {
    if (this.wdStartMs < 0) this.wdStartMs = nowMs;
    if (currentTime !== this.wdTime) {
      // the first sighting is not movement
      if (!Number.isNaN(this.wdTime)) this.wdChangedMs = nowMs;
      this.wdTime = currentTime;
    }
    if (this.source === 'currentTime') {
      const last = Math.max(this.lastNewMs, this.wdChangedMs, this.wdStartMs);
      if (video.playing && nowMs - last >= TIMER_AFTER_MS) {
        this.source = 'timer';
        return true;
      }
      return false;
    }
    if (this.source !== 'rvfc') return false;
    const last = Math.max(this.lastNewMs, this.lastDoneMs);
    const since = last < 0 ? Infinity : nowMs - last;
    const moving = this.wdChangedMs >= 0 && nowMs - this.wdChangedMs < STALL_MS;
    if (since > STALL_MS && moving) {
      this.source = 'currentTime';
      return true;
    }
    // iOS WebKit with a camera MediaStream: rVFC can deliver one frame and then go silent while
    // neither the decoded-frame counter nor currentTime moves, so polling would see nothing
    // either. The video plays with data: go straight to the timer (the engine checks pixels).
    // rVFC keeps calling back but nothing counts as new (a frame key that never changes): timer
    // (repeated callbacks, not one long one: a first pose call can block for seconds)
    if (video.playing && this.lastNewMs >= 0 && nowMs - this.lastNewMs >= TIMER_AFTER_MS && this.repeats >= 10 && nowMs - this.lastRepeatMs < STALL_MS) {
      this.source = 'timer';
      return true;
    }
    const quiet = Math.max(last, this.wdStartMs);
    if (video.playing && !moving && nowMs - quiet >= TIMER_AFTER_MS) {
      this.source = 'timer';
      return true;
    }
    return false;
  }
}
