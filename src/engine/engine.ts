// The hot loop. Runs once per camera frame (requestVideoFrameCallback, or
// requestAnimationFrame where that is missing), entirely outside React: pose,
// skeleton overlay, probe text and state badge are written straight to the DOM
// through refs. React only hears about discrete events (a finished shot).
import { FpsMeter } from '../camera/fpsMeter.ts';
import { createPose, type Landmark, type PoseRunner } from '../pose/pose.ts';
import { readBarcode } from './barcode.ts';
import { drawSkeleton } from './skeleton.ts';

export type EngineDom = {
  video: HTMLVideoElement;
  overlay: HTMLCanvasElement;
  probe: HTMLElement;
  badge: HTMLElement;
};

export type FrameCtx = { tS: number; landmarks: Landmark[] | null; video: HTMLVideoElement; w: number; h: number };
export type FrameHook = (f: FrameCtx) => void;

export type DebugInfo = {
  camera: { width: number; height: number; fps: number; frames: number; settingsFps: number };
  pose: { frames: number; detected: number; delegate: string; ms: number };
  state: string;
  [k: string]: unknown;
};

export class Engine {
  readonly dom: EngineDom;
  readonly debug: DebugInfo;
  private pose: PoseRunner | null = null;
  private camFps = new FpsMeter(1);
  private poseMs = 0;
  private running = false;
  private lastMediaTime = -1;
  private hooks: FrameHook[] = [];
  private lastProbe = 0;
  /** Replaces pose detection (tests); returns landmarks for the current frame. */
  poseOverride: ((video: HTMLVideoElement) => Landmark[] | null) | null = null;
  lastLandmarks: Landmark[] | null = null;
  settingsFps = 0;
  /** ?trace=1 (tests): per-frame clip index and hand position. */
  trace: { i: number; t: number; hx: number; hy: number }[] | null = null;

  constructor(dom: EngineDom) {
    this.dom = dom;
    this.debug = { camera: { width: 0, height: 0, fps: 0, frames: 0, settingsFps: 0 }, pose: { frames: 0, detected: 0, delegate: '', ms: 0 }, state: 'IDLE' };
    (window as unknown as { __swingcam: DebugInfo }).__swingcam = this.debug;
  }

  onFrame(h: FrameHook) {
    this.hooks.push(h);
  }

  async start() {
    const q = new URLSearchParams(location.search).get('delegate');
    // IMAGE mode (default): a fresh detection every frame, no temporal smoothing. VIDEO mode tracks
    // and smooths, which is cheaper but lags ~0.1 s in the slow phases (takeaway, top) and not at
    // impact, so it shortens the measured downswing. ?posemode=video switches.
    const mode = new URLSearchParams(location.search).get('posemode')?.toUpperCase() === 'VIDEO' ? 'VIDEO' : 'IMAGE';
    this.pose = await createPose(q?.toLowerCase() === 'cpu' ? 'CPU' : 'GPU', mode);
    this.debug.pose.delegate = this.pose.delegate + ' ' + mode;
    if (new URLSearchParams(location.search).has('trace')) this.debug.trace = this.trace = [];
    this.running = true;
    if (this.stepFps) void this.stepLoop(this.stepFps);
    else this.schedule();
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
    this.pose?.close();
    this.pose = null;
  }

  get fps() {
    return this.camFps.fps;
  }

  private schedule() {
    if (!this.running) return;
    const v = this.dom.video;
    if ('requestVideoFrameCallback' in v) v.requestVideoFrameCallback((now, meta) => this.frame(Number.isFinite(meta.captureTime) ? meta.captureTime! : now, meta.mediaTime));
    else requestAnimationFrame((now) => this.frame(now, (v as HTMLVideoElement).currentTime));
  }

  private frame(nowMs: number, mediaTime: number) {
    try {
      if (mediaTime !== this.lastMediaTime) {
        this.lastMediaTime = mediaTime;
        this.process(nowMs);
      }
    } finally {
      this.schedule();
    }
  }

  private process(nowMs: number) {
    const { video, overlay } = this.dom;
    const w = video.videoWidth, h = video.videoHeight;
    if (!w || !h || !this.pose) return;
    this.camFps.tick(nowMs);
    const d = this.debug;
    d.camera.frames++;
    d.camera.width = w;
    d.camera.height = h;
    d.camera.fps = this.camFps.fps;
    // pose on the unmirrored frame
    let lms: Landmark[] | null;
    if (this.poseOverride) lms = this.poseOverride(video);
    else {
      const r = this.pose.detect(video, nowMs);
      lms = r.landmarks;
      this.poseMs = this.poseMs ? this.poseMs * 0.9 + r.ms * 0.1 : r.ms;
    }
    this.lastLandmarks = lms;
    d.pose.frames++;
    if (lms) d.pose.detected++;
    d.pose.ms = this.poseMs;
    if (overlay.width !== w || overlay.height !== h) {
      overlay.width = w;
      overlay.height = h;
    }
    const ctx = overlay.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    drawSkeleton(ctx, lms, w, h);
    const f: FrameCtx = { tS: nowMs / 1000, landmarks: lms, video, w, h };
    if (this.trace) this.trace.push({ i: readBarcode(video), t: f.tS, hx: lms ? (lms[15].x + lms[16].x) / 2 : NaN, hy: lms ? (lms[15].y + lms[16].y) / 2 : NaN });
    for (const hook of this.hooks) hook(f);
    if (nowMs - this.lastProbe > 500) {
      this.lastProbe = nowMs;
      this.dom.probe.textContent = `${w}×${h} · ${this.camFps.fps.toFixed(1)} fps (asked ${this.settingsFps ? this.settingsFps.toFixed(0) : '?'}) · pose ${this.poseMs.toFixed(1)} ms ${this.pose.delegate}`;
    }
  }

  /** Overlay 2D context for hooks that draw after the skeleton. */
  get overlayCtx() {
    return this.dom.overlay.getContext('2d')!;
  }
}
