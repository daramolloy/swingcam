// The hot loop. Runs once per camera frame (requestVideoFrameCallback, or requestAnimationFrame
// polling of video.currentTime where rVFC is missing or never fires), entirely outside React:
// pose, skeleton overlay and state badge are written straight to the DOM through refs. React only
// hears about discrete events (a finished shot).
// The probe text is written by a 500 ms watchdog timer on the wall clock, not by the frame loop,
// so it keeps updating (and says 'video paused' / 'no new frames') when frames stop arriving.
import { FrameClock, type FrameSource } from '../camera/frameClock.ts';
import { DelegateChooser, type ChooserMode } from '../pose/delegateChooser.ts';
import { createPose, type Landmark, type PoseRunner } from '../pose/pose.ts';
import { PoseFilter } from '../pose/poseFilter.ts';
import { APP_VERSION, versionLabel } from '../version.ts';
import { readBarcode } from './barcode.ts';
import { drawSkeleton } from './skeleton.ts';

export type EngineDom = {
  video: HTMLVideoElement;
  overlay: HTMLCanvasElement;
  probe: HTMLElement;
  badge: HTMLElement;
};

/** landmarks: after the pose filter; raw: straight from the landmarker (the session recorder keeps these) */
export type FrameCtx = { tS: number; landmarks: Landmark[] | null; raw?: Landmark[] | null; video: HTMLVideoElement; w: number; h: number };
export type FrameHook = (f: FrameCtx) => void;

export type DebugInfo = {
  camera: { width: number; height: number; fps: number; frames: number; settingsFps: number };
  pose: { frames: number; detected: number; delegate: string; ms: number; warmupMs: number; gpuMs: number | null; cpuMs: number | null; summary: string };
  video: { state: string; source: FrameSource; paused: boolean; readyState: number; frames: number; lastFrameAgeMs: number | null; rvfc: boolean };
  version: string;
  errors: string[];
  state: string;
  [k: string]: unknown;
};

/** Frame identity for polling: the decoded-frame counter where it counts (Chromium and WebKit
 *  count camera frames in getVideoPlaybackQuality), else video.currentTime. A camera stream's
 *  currentTime advances on every display refresh in Chromium (measured: 122 distinct values in
 *  2 s against 59 real frames), so on its own it would report the screen rate, not the camera's. */
export function frameKey(v: HTMLVideoElement): number {
  const n = v.getVideoPlaybackQuality?.().totalVideoFrames ?? 0;
  return n > 0 ? n : v.currentTime;
}

export class Engine {
  readonly dom: EngineDom;
  readonly debug: DebugInfo;
  private pose: PoseRunner | null = null;
  private clock: FrameClock | null = null;
  private chooser: DelegateChooser | null = null;
  private mode: 'VIDEO' | 'IMAGE' = 'IMAGE';
  private running = false;
  /** bumped when the frame source changes, so stale rVFC callbacks stop rescheduling */
  private loopGen = 0;
  private hooks: FrameHook[] = [];
  private watchdog = 0;
  /** Replaces pose detection (tests); returns landmarks for the current frame. */
  poseOverride: ((video: HTMLVideoElement) => Landmark[] | null) | null = null;
  lastLandmarks: Landmark[] | null = null;
  /** pose robustness filter between the landmarker and the hooks (swing machine, skeleton) */
  readonly poseFilter = new PoseFilter();
  settingsFps = 0;
  /** ?trace=1 (tests): per-frame clip index and hand position. */
  trace: { i: number; t: number; hx: number; hy: number }[] | null = null;

  constructor(dom: EngineDom) {
    this.dom = dom;
    this.debug = {
      camera: { width: 0, height: 0, fps: 0, frames: 0, settingsFps: 0 },
      pose: { frames: 0, detected: 0, delegate: '', ms: 0, warmupMs: 0, gpuMs: null, cpuMs: null, summary: '' },
      video: { state: 'no frames yet', source: 'rvfc', paused: true, readyState: 0, frames: 0, lastFrameAgeMs: null, rvfc: false },
      version: APP_VERSION.sha,
      errors: [],
      state: 'IDLE',
    };
    (window as unknown as { __swingcam: DebugInfo }).__swingcam = this.debug;
  }

  onFrame(h: FrameHook) {
    this.hooks.push(h);
  }

  async start() {
    const q = new URLSearchParams(location.search).get('delegate')?.toUpperCase();
    // IMAGE mode (default): a fresh detection every frame, no temporal smoothing. VIDEO mode tracks
    // and smooths, which is cheaper but lags ~0.1 s in the slow phases (takeaway, top) and not at
    // impact, so it shortens the measured downswing. ?posemode=video switches.
    const mode = new URLSearchParams(location.search).get('posemode')?.toUpperCase() === 'VIDEO' ? 'VIDEO' : 'IMAGE';
    // ?delegate=cpu / gpu forces one; by default GPU, with an automatic switch to the CPU when
    // the GPU steady state is slow (see DelegateChooser)
    const forced: ChooserMode = q === 'CPU' ? 'CPU' : q === 'GPU' ? 'GPU' : 'auto';
    this.mode = mode;
    this.pose = await createPose(forced === 'CPU' ? 'CPU' : 'GPU', mode);
    this.chooser = new DelegateChooser(forced, this.pose.delegate);
    this.debug.pose.delegate = this.pose.delegate + ' ' + mode;
    if (new URLSearchParams(location.search).has('trace')) this.debug.trace = this.trace = [];
    const v = this.dom.video;
    this.clock = new FrameClock('requestVideoFrameCallback' in v);
    this.running = true;
    this.watchdog = window.setInterval(() => this.tick(), 500);
    if (this.stepFps) void this.stepLoop(this.stepFps);
    else this.schedule();
  }

  /** Watchdog (wall clock): rVFC fallback, probe text, debug numbers. */
  private tick() {
    const v = this.dom.video, c = this.clock, ch = this.chooser;
    if (!c || !ch) return;
    const now = performance.now();
    if (!this.stepFps && c.watchdog(now, frameKey(v), { playing: !v.paused && v.readyState >= 2 })) {
      this.loopGen++;
      this.schedule();
    }
    const d = this.debug;
    const state = this.stepFps ? 'ok' : c.state(now, v.paused);
    const rvfc = 'requestVideoFrameCallback' in v;
    const age = c.lastFrameAgeMs(now);
    d.video = { state, source: c.source, paused: v.paused, readyState: v.readyState, frames: c.frames, lastFrameAgeMs: age, rvfc };
    d.camera.fps = this.stepFps ? this.stepFps : state === 'ok' ? c.fps(now) : 0;
    const w = v.videoWidth, h = v.videoHeight;
    const asked = this.settingsFps ? this.settingsFps.toFixed(0) : '?';
    const cam = state === 'ok' ? `${d.camera.fps.toFixed(1)} fps` : `0 fps — ${state}${state === 'video paused' ? ' (tap here)' : ''}`;
    const src = c.source === 'rvfc' ? '' : c.source === 'timer' ? ' · timer' : ' · polled';
    const err = d.errors.length ? `\nerror: ${d.errors[d.errors.length - 1]}` : '';
    const ageText = age === null ? 'none yet' : age < 10_000 ? `${age.toFixed(0)} ms ago` : `${(age / 1000).toFixed(0)} s ago`;
    this.dom.probe.textContent =
      `${versionLabel()}\n` +
      `${w}×${h} · ${cam} (asked ${asked})${src}\n` +
      `frames ${c.frames} · last ${ageText} · readyState ${v.readyState} · ${v.paused ? 'paused' : 'playing'} · rVFC ${rvfc ? 'yes' : 'no'}\n` +
      `pose ${ch.describe()}${err}`;
    this.dom.probe.dataset.video = state;
  }

  /** The probe is tappable: a paused video (iOS can pause it on interruptions) is resumed. */
  resume() {
    void this.dom.video.play().catch((e) => this.error(e));
  }

  private error(e: unknown) {
    const m = e instanceof Error ? e.message : String(e);
    if (this.debug.errors[this.debug.errors.length - 1] !== m) this.debug.errors.push(m);
    if (this.debug.errors.length > 5) this.debug.errors.shift();
  }

  private switchDelegate(to: 'GPU' | 'CPU') {
    createPose(to, this.mode)
      .then((p) => {
        if (!this.running || p.delegate !== to) {
          p.close();
          this.chooser?.switched(null);
          return;
        }
        this.pose?.close();
        this.pose = p;
        this.chooser?.switched(to);
        this.debug.pose.delegate = to + ' ' + this.mode;
      })
      .catch((e) => {
        this.error(e);
        this.chooser?.switched(null);
      });
  }

  /** Test clips (?clip=...): step through a video file frame by frame, so results do not depend
   *  on how fast this machine runs pose. Frame k is processed at time k / fps. */
  stepFps = 0;
  stepLoops = 3;
  private async stepLoop(fps: number) {
    const v = this.dom.video;
    const n = Math.round(v.duration * fps);
    for (let k = 0; this.running && k < n * this.stepLoops; k++) {
      const i = k % n;
      await new Promise<void>((r) => {
        v.addEventListener('seeked', () => r(), { once: true });
        v.currentTime = (i + 0.5) / fps;
      });
      this.process((k * 1000) / fps);
    }
    this.debug.stepDone = true;
  }

  stop() {
    this.running = false;
    clearInterval(this.watchdog);
    this.pose?.close();
    this.pose = null;
  }

  get fps() {
    return this.debug.camera.fps;
  }

  private schedule() {
    if (!this.running || !this.clock) return;
    const v = this.dom.video;
    const gen = this.loopGen;
    if (this.clock.source === 'rvfc') {
      v.requestVideoFrameCallback((now, meta) => {
        if (gen === this.loopGen) this.frame(gen, now, meta.mediaTime, meta.captureTime);
      });
    } else requestAnimationFrame((now) => {
      if (gen === this.loopGen) this.frame(gen, now, this.clock!.source === 'timer' ? this.clock!.timerKey(now) : frameKey(v));
    });
  }

  private frame(gen: number, nowMs: number, mediaTime: number, captureTime?: number) {
    try {
      const t = this.clock!.frame(nowMs, mediaTime, captureTime);
      if (t !== null) this.process(t);
    } catch (e) {
      this.error(e);
    } finally {
      this.clock!.done(performance.now());
      if (gen === this.loopGen) this.schedule();
    }
  }

  private process(nowMs: number) {
    const { video, overlay } = this.dom;
    const w = video.videoWidth, h = video.videoHeight;
    if (!w || !h || !this.pose) return;
    const d = this.debug;
    d.camera.frames++;
    d.camera.width = w;
    d.camera.height = h;
    // pose on the unmirrored frame
    let lms: Landmark[] | null;
    if (this.poseOverride) lms = this.poseOverride(video);
    else {
      const r = this.pose.detect(video, nowMs);
      lms = r.landmarks;
      const ch = this.chooser!;
      const to = ch.record(r.ms);
      if (to) this.switchDelegate(to);
      const t = ch.timing[ch.current];
      d.pose.ms = t.steadyMs ?? r.ms;
      d.pose.warmupMs = t.warmupMs ?? 0;
      d.pose.gpuMs = ch.timing.GPU.steadyMs;
      d.pose.cpuMs = ch.timing.CPU.steadyMs;
      d.pose.summary = ch.describe();
    }
    this.lastLandmarks = lms;
    d.pose.frames++;
    if (lms) d.pose.detected++;
    // confidence gating, short-occlusion hold, hidden-wrist fill, glitch reject, One-Euro smoothing
    const raw = lms;
    lms = this.poseFilter.update(nowMs / 1000, lms);
    if (overlay.width !== w || overlay.height !== h) {
      overlay.width = w;
      overlay.height = h;
    }
    const ctx = overlay.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    drawSkeleton(ctx, lms, w, h);
    const f: FrameCtx = { tS: nowMs / 1000, landmarks: lms, raw, video, w, h };
    if (this.trace) this.trace.push({ i: readBarcode(video), t: f.tS, hx: lms ? (lms[15].x + lms[16].x) / 2 : NaN, hy: lms ? (lms[15].y + lms[16].y) / 2 : NaN });
    // one failing hook must not stall the loop or the others; the probe shows the error
    for (const hook of this.hooks) {
      try {
        hook(f);
      } catch (e) {
        this.error(e);
      }
    }
  }

  /** Overlay 2D context for hooks that draw after the skeleton. */
  get overlayCtx() {
    return this.dom.overlay.getContext('2d')!;
  }
}
