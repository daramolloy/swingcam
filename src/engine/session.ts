// Per-frame swing logic on top of the Engine: state machine, the replay ring buffer
// (preallocated canvases), mat snapshots and the state badge. Still no React in here:
// the only way out is the `onShot` callback, once per swing.
import { FrameRing } from '../core/ringBuffer.ts';
import { SwingStateMachine, type Sensitivity, type SwingEvent, type SwingState, type SwingTiming } from '../core/swingState.ts';
import { PHASE_COLOR, ShotFlow, type Phase } from '../core/shotFlow.ts';
import type { Engine, FrameCtx } from './engine.ts';
import { LandmarkLog } from '../diag/sessionRecorder.ts';

export const REPLAY_SECONDS = 2.0;
/** Memory: the two replay rings are 2 x (seconds x fps + 1) canvases of REPLAY_WIDTH. They are sized
 *  by the camera's own rate (30 fps: half the slots of 60), clamped to 15-60, and freed by dispose()
 *  (iOS WebKit caps the total canvas memory of a page). */
export function ringFpsFor(cameraFps: number) {
  return Math.max(15, Math.min(60, Math.round(cameraFps || 60)));
}
const REPLAY_WIDTH = 384;

export type ReplaySlot = { canvas: HTMLCanvasElement; lms: Float32Array; has: boolean };
export type Replay = { ring: FrameRing<ReplaySlot>; width: number; height: number; timing: SwingTiming };

/** Full-resolution still of the camera frame (for the mat), unmirrored. */
export type Still = { t: number; image: ImageData };

/** Hands (mean of the wrists, normalized image coordinates) and state per frame. */
export type TracePoint = { t: number; x: number; y: number; state: SwingState };

export type ShotCapture = {
  timing: SwingTiming;
  replay: Replay;
  before: Still | null;
  after: Still | null;
  address: Still | null;
  fps: number;
  /** the last TRACE_SECONDS of hand trace and states up to 'after' */
  trace: TracePoint[];
  events: SwingEvent[];
};

export const TRACE_SECONDS = 6;
const TRACE_N = TRACE_SECONDS * 60 + 1;
const STATES: SwingState[] = ['IDLE', 'ADDRESS', 'BACKSWING', 'DOWNSWING', 'FOLLOW_THROUGH', 'PROCESS'];

export type SessionHooks = {
  onShot: (c: ShotCapture) => void;
  onAddress?: (still: Still) => void;
  onEvent?: (e: SwingEvent) => void;
};

export class SwingSession {
  readonly machine: SwingStateMachine;
  private live: FrameRing<ReplaySlot> | null = null;
  private spare: FrameRing<ReplaySlot> | null = null;
  private w = 0;
  private h = 0;
  private grab: HTMLCanvasElement = document.createElement('canvas');
  private before: Still | null = null;
  private address: Still | null = null;
  private lastPhase: Phase | null = null;
  private lastWaiting = '';
  private lastT = 0;
  /** READY / ADDRESS / SWING / RESULT on the badge, with what it waits for */
  readonly flow = new ShotFlow();
  private hooks: SessionHooks;
  private engine: Engine;
  events: SwingEvent[] = [];
  /** raw landmarks of the last seconds, for saving a shot as a session file */
  readonly log = new LandmarkLog(8, 60);
  // preallocated trace ring (written every frame, read only when a shot is captured)
  private trT = new Float64Array(TRACE_N);
  private trX = new Float32Array(TRACE_N);
  private trY = new Float32Array(TRACE_N);
  private trS = new Uint8Array(TRACE_N);
  private trHead = 0;
  private trCount = 0;

  /** The trace, oldest first, within the last TRACE_SECONDS. */
  trace(): TracePoint[] {
    const out: TracePoint[] = [];
    if (!this.trCount) return out;
    const newest = this.trT[(this.trHead - 1 + TRACE_N) % TRACE_N];
    for (let k = this.trCount; k >= 1; k--) {
      const i = (this.trHead - k + TRACE_N) % TRACE_N;
      if (this.trT[i] >= newest - TRACE_SECONDS) out.push({ t: this.trT[i], x: this.trX[i], y: this.trY[i], state: STATES[this.trS[i]] });
    }
    return out;
  }

  private replaySeconds: number;
  private ringFps: number;

  constructor(engine: Engine, hooks: SessionHooks, handedness: 'right' | 'left' = 'right', opts: { replaySeconds?: number; cameraFps?: number; sensitivity?: Sensitivity } = {}) {
    this.engine = engine;
    this.replaySeconds = opts.replaySeconds ?? REPLAY_SECONDS;
    this.ringFps = ringFpsFor(opts.cameraFps ?? 60);
    this.hooks = hooks;
    this.machine = new SwingStateMachine({ handedness });
    this.machine.setSensitivity(opts.sensitivity ?? 'normal');
    engine.onFrame((f) => this.frame(f));
    engine.debug.events = this.events;
    engine.debug.swingRejects = this.machine.rejects;
  }

  setSensitivity(s: Sensitivity) {
    this.machine.setSensitivity(s);
    this.machine.reset();
  }

  /** a locked mat makes the address spot certain: the impact zone can be tighter */
  setMatLocked(on: boolean) {
    (this.machine.opts as { matLocked: boolean }).matLocked = on;
  }

  setHandedness(h: 'right' | 'left') {
    (this.machine.opts as { handedness: 'right' | 'left' }).handedness = h;
    this.machine.reset();
  }

  private makeRing(w: number, h: number) {
    const rh = Math.round((REPLAY_WIDTH * h) / w);
    return new FrameRing<ReplaySlot>(this.replaySeconds, this.ringFps, () => {
      const canvas = document.createElement('canvas');
      canvas.width = REPLAY_WIDTH;
      canvas.height = rh;
      return { canvas, lms: new Float32Array(33 * 3), has: false };
    });
  }

  /** Copy the current camera frame at full resolution (unmirrored). */
  still(video: HTMLVideoElement, t: number): Still {
    const c = this.grab;
    if (c.width !== video.videoWidth || c.height !== video.videoHeight) {
      c.width = video.videoWidth;
      c.height = video.videoHeight;
    }
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(video, 0, 0);
    return { t, image: ctx.getImageData(0, 0, c.width, c.height) };
  }

  /** Free the replay canvases (a 0x0 canvas releases its backing store at once, also on iOS). */
  dispose() {
    for (const r of [this.live, this.spare]) r?.forEachSlot((s) => {
      s.canvas.width = 0;
      s.canvas.height = 0;
    });
    this.live = this.spare = null;
    this.grab.width = this.grab.height = 0;
  }

  private frame(f: FrameCtx) {
    if (f.w !== this.w || f.h !== this.h || !this.live) {
      this.w = f.w;
      this.h = f.h;
      this.dispose();
      this.live = this.makeRing(f.w, f.h);
      this.spare = this.makeRing(f.w, f.h);
      this.engine.debug.memory = { ringSlots: this.live.capacity + this.spare.capacity, ringFps: this.ringFps, replaySeconds: this.replaySeconds };
      (this.machine.opts as { aspect: number }).aspect = f.w / f.h;
    }
    const lms = f.landmarks;
    this.log.push(f.tS, f.raw === undefined ? lms : f.raw);
    this.live.push(f.tS, (slot) => {
      slot.canvas.getContext('2d')!.drawImage(f.video, 0, 0, slot.canvas.width, slot.canvas.height);
      slot.has = !!lms;
      if (lms) for (let i = 0; i < 33; i++) {
        slot.lms[i * 3] = lms[i].x;
        slot.lms[i * 3 + 1] = lms[i].y;
        slot.lms[i * 3 + 2] = lms[i].visibility;
      }
    });
    const evs = this.machine.update(f.tS, lms);
    const st = this.machine.state;
    {
      const i = this.trHead;
      this.trT[i] = f.tS;
      this.trX[i] = lms ? (lms[15].x + lms[16].x) / 2 : NaN;
      this.trY[i] = lms ? (lms[15].y + lms[16].y) / 2 : NaN;
      this.trS[i] = STATES.indexOf(st);
      this.trHead = (i + 1) % TRACE_N;
      this.trCount = Math.min(this.trCount + 1, TRACE_N);
    }
    for (const e of evs) this.handle(e, f);
    this.lastT = f.tS;
    this.flow.update(f.tS, this.machine, evs);
    this.engine.debug.state = this.machine.state;
    this.showFlow();
  }

  /** The golfer says the last shot was not a swing: READY at once, re-arm on the next address. */
  notASwing() {
    this.flow.notASwing(this.lastT, this.machine);
    this.showFlow();
  }

  private showFlow() {
    const { phase, waiting } = this.flow;
    this.engine.debug.flow = { phase, waiting };
    const { badge, hint } = this.engine.dom;
    if (phase !== this.lastPhase) {
      this.lastPhase = phase;
      badge.textContent = phase;
      badge.style.background = PHASE_COLOR[phase];
      badge.dataset.phase = phase;
    }
    if (waiting !== this.lastWaiting) {
      this.lastWaiting = waiting;
      badge.title = waiting;
      if (hint) hint.textContent = waiting;
    }
  }

  private handle(e: SwingEvent, f: FrameCtx) {
    this.events.push(e);
    if (e.type === 'idle') {
      // every attempt the detector gave up on, with its numbers: ?debug=1 log (and diagnostics)
      const r = this.machine.rejects[this.machine.rejects.length - 1];
      console.info('swing:', e.reason, r && r.t === e.t ? JSON.stringify({ from: r.from, backswingS: r.backswingS, downswingS: r.downswingS, hipSpeed: r.hipSpeed, stepT: r.stepT }) : '');
    }
    if (this.events.length > 200) this.events.splice(0, 100);
    this.hooks.onEvent?.(e);
    switch (e.type) {
      case 'address':
        this.address = this.still(f.video, f.tS);
        this.before = null;
        this.hooks.onAddress?.(this.address);
        break;
      case 'takeaway':
        // the club has left the ball: this is the cleanest "before" view of the mat
        this.before = this.still(f.video, f.tS);
        break;
      case 'after': {
        const after = this.still(f.video, f.tS);
        // swap the rings: the frozen one becomes this shot's replay
        const replayRing = this.live!;
        replayRing.frozen = true;
        this.live = this.spare!;
        this.live.clear();
        this.live.frozen = false;
        this.spare = replayRing;
        const rh = replayRing.items()[0]?.slot.canvas.height ?? 0;
        this.hooks.onShot({
          timing: e.timing,
          replay: { ring: replayRing, width: REPLAY_WIDTH, height: rh, timing: e.timing },
          before: this.before ?? this.address,
          after,
          address: this.address,
          fps: this.engine.fps,
          trace: this.trace(),
          events: this.events.filter((x) => x.t >= e.timing.addressT - 0.5),
        });
        this.machine.finishProcessing();
        break;
      }
      default:
        break;
    }
  }
}
