// The hot loop. Runs once per camera frame (requestVideoFrameCallback, or requestAnimationFrame
// polling of video.currentTime where rVFC is missing or never fires), entirely outside React:
// pose, skeleton overlay and state badge are written straight to the DOM through refs. React only
// hears about discrete events (a finished shot).
// The probe text is written by a 500 ms watchdog timer on the wall clock, not by the frame loop,
// so it keeps updating (and says 'video paused' / 'no new frames') when frames stop arriving.
// Adaptive quality (perf/quality.ts) lowers the pose input size, then the pose rate (pose on every
// 2nd or 3rd frame; the other frames are skipped entirely) when pose cannot keep up with the camera.
// Hidden page: pose and hooks pause (battery). A low battery (where getBattery exists) caps quality.
import { FrameClock, STALL_MS, type FrameSource } from '../camera/frameClock.ts';
import { FpsMeter } from '../camera/fpsMeter.ts';
import { DelegateChooser, type ChooserMode } from '../pose/delegateChooser.ts';
import { createPose, createStubPose, type Landmark, type PoseRunner } from '../pose/pose.ts';
import { PoseFilter } from '../pose/poseFilter.ts';
import { APP_VERSION, versionLabel } from '../version.ts';
import { readBarcode } from './barcode.ts';
import type { DeviceCaps, Profile } from '../device/caps.ts';
import { pwaStatus } from '../device/pwa.ts';
import { AdaptiveQuality } from '../perf/quality.ts';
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
  /** frames: frames handed to pose and the swing buffer (process()); consumedFps and lastFrameAtMs over those same frames */
  camera: { width: number; height: number; fps: number; frames: number; settingsFps: number; facing: string; attempts: number; label: string; sourceFps: number; consumedFps: number; lastFrameAtMs: number | null };
  /** error: the last pose failure (model load, delegate init, a detect call), '' while pose works; failures: detect calls that threw */
  pose: { frames: number; detected: number; delegate: string; ms: number; warmupMs: number; gpuMs: number | null; cpuMs: number | null; summary: string; error: string; failures: number };
  video: { state: string; source: FrameSource; paused: boolean; readyState: number; frames: number; lastFrameAgeMs: number | null; rvfc: boolean };
  version: string;
  errors: string[];
  state: string;
  device: { os: string; browser: string; engine: string; mobile: boolean; features: object; profile: Profile | null } | null;
  quality: { adaptive: boolean; level: number; inputMax: number; stride: number; meanMs: number; budgetMs: number; changes: number; floor: number };
  memory: { ringSlots: number; ringFps: number; replaySeconds: number };
  power: { paused: boolean; wakeLock: string; battery: string };
  pwa: typeof pwaStatus;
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
  readonly quality: AdaptiveQuality;
  readonly profile: Profile | null;
  /** adapt quality (off for stepped test clips, which must run pose on every frame, and ?quality=off) */
  private adaptive = true;
  private paused = false;
  private frameNo = 0;
  /** decoded-frame counter at the last watchdog tick, for the camera's own delivery rate */
  private decoded = { n: -1, t: 0 };
  /** consecutive detect calls that threw */
  private detectFails = 0;
  /** rate of the frames process() actually takes (what pose and the swing buffer see) */
  private consumed = new FpsMeter(1);
  /** tiny canvas for the timer source's pixel check (a frame is new when the picture changed) */
  private keyCanvas: HTMLCanvasElement | null = null;
  /** camera delivery rate (fps), independent of how fast frames are processed */
  sourceFps = 0;
  /** Replaces pose detection (tests); returns landmarks for the current frame. */
  poseOverride: ((video: HTMLVideoElement) => Landmark[] | null) | null = null;
  lastLandmarks: Landmark[] | null = null;
  /** pose robustness filter between the landmarker and the hooks (swing machine, skeleton) */
  readonly poseFilter = new PoseFilter();
  settingsFps = 0;
  /** ?trace=1 (tests): per-frame clip index and hand position. */
  trace: { i: number; t: number; hx: number; hy: number }[] | null = null;

  constructor(dom: EngineDom, device: { caps: DeviceCaps; profile: Profile } | null = null) {
    this.dom = dom;
    this.profile = device?.profile ?? null;
    this.quality = new AdaptiveQuality({ start: this.profile?.startLevel ?? 0 });
    const c = device?.caps;
    this.debug = {
      camera: { width: 0, height: 0, fps: 0, frames: 0, settingsFps: 0, facing: '', attempts: 0, label: '', sourceFps: 0, consumedFps: 0, lastFrameAtMs: null },
      pose: { frames: 0, detected: 0, delegate: '', ms: 0, warmupMs: 0, gpuMs: null, cpuMs: null, summary: '', error: '', failures: 0 },
      video: { state: 'no frames yet', source: 'rvfc', paused: true, readyState: 0, frames: 0, lastFrameAgeMs: null, rvfc: false },
      version: APP_VERSION.sha,
      errors: [],
      state: 'IDLE',
      device: c ? { os: c.os, browser: c.browser, engine: c.engine, mobile: c.mobile, features: c.features, profile: this.profile } : null,
      quality: { adaptive: true, level: 0, inputMax: 0, stride: 1, meanMs: 0, budgetMs: 0, changes: 0, floor: 0 },
      memory: { ringSlots: 0, ringFps: 0, replaySeconds: 0 },
      power: { paused: false, wakeLock: 'none', battery: 'unknown' },
      pwa: pwaStatus,
    };
    this.syncQuality();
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
    // the device profile picks the first delegate (Firefox or no WebGL2: CPU)
    const prefer = forced === 'auto' ? (this.profile?.delegate ?? 'GPU') : forced;
    this.adaptive = !this.stepFps && new URLSearchParams(location.search).get('quality') !== 'off';
    this.debug.quality.adaptive = this.adaptive;
    try {
      this.pose = new URLSearchParams(location.search).has('posestub') ? createStubPose(prefer, this.quality.current.inputMax) : await createPose(prefer, mode, this.quality.current.inputMax);
    } catch (e) {
      this.debug.pose.error = e instanceof Error ? e.message : String(e);
      throw e;
    }
    if (this.pose.initError) this.debug.pose.error = `${this.pose.initError}; using CPU`;
    this.watchBattery();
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
    // The camera's delivery rate from the decoded-frame counter (not the processing rate, which
    // drops when pose blocks the loop and would make the quality budget chase itself).
    const n = v.getVideoPlaybackQuality?.().totalVideoFrames ?? 0;
    if (n > 0 && this.decoded.n >= 0 && n > this.decoded.n && now > this.decoded.t) {
      const r = ((n - this.decoded.n) * 1000) / (now - this.decoded.t);
      this.sourceFps = this.sourceFps ? 0.7 * this.sourceFps + 0.3 * r : r;
    }
    if (n > 0) this.decoded = { n, t: now };
    d.camera.sourceFps = this.sourceFps;
    const lastAt = d.camera.lastFrameAtMs;
    d.camera.consumedFps = lastAt !== null && now - lastAt <= STALL_MS ? this.consumed.fps : 0;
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
    const q = this.quality.current;
    const ql = this.adaptive ? ` · L${this.quality.level} ${q.inputMax}px${q.stride > 1 ? ` 1/${q.stride}` : ''}` : '';
    const pz = this.paused ? ' · paused (hidden)' : '';
    const ageText = age === null ? 'none yet' : age < 10_000 ? `${age.toFixed(0)} ms ago` : `${(age / 1000).toFixed(0)} s ago`;
    this.dom.probe.textContent =
      `${versionLabel()}\n` +
      `${w}×${h} · ${cam} (asked ${asked})${src}\n` +
      `frames ${c.frames} · last ${ageText} · readyState ${v.readyState} · ${v.paused ? 'paused' : 'playing'} · rVFC ${rvfc ? 'yes' : 'no'}\n` +
      `pose ${ch.describe()}${ql}${pz}${err}`;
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
        p.setMaxSide(this.quality.current.inputMax);
        this.quality.reset();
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
  /** Demo mode: never run ahead of real time (a fast device would otherwise fast-forward). */
  stepRealtime = false;
  private async stepLoop(fps: number) {
    const v = this.dom.video;
    const n = Math.round(v.duration * fps);
    const t0 = performance.now();
    for (let k = 0; this.running && k < n * this.stepLoops; k++) {
      const i = k % n;
      const ahead = t0 + (k * 1000) / fps - performance.now();
      if (this.stepRealtime && ahead > 1) await new Promise((r) => setTimeout(r, ahead));
      await new Promise<void>((r) => {
        v.addEventListener('seeked', () => r(), { once: true });
        v.currentTime = (i + 0.5) / fps;
      });
      this.process((k * 1000) / fps);
    }
    this.debug.stepDone = true;
  }

  /** Hidden page: skip pose and hooks (battery); the camera keeps running so resuming is instant. */
  setPaused(p: boolean) {
    this.paused = p;
    this.debug.power.paused = p;
  }

  private syncQuality() {
    const q = this.quality, dq = this.debug.quality;
    dq.level = q.level;
    dq.inputMax = q.current.inputMax;
    dq.stride = q.current.stride;
    dq.meanMs = q.lastMeanMs;
    dq.budgetMs = q.budgetMs;
    dq.changes = q.changes;
    dq.floor = q.floor;
  }

  /** Battery saver where the Battery Status API exists (Chromium): below 20 % and unplugged, cap quality at level 2. */
  private watchBattery() {
    const nav = navigator as Navigator & { getBattery?: () => Promise<EventTarget & { level: number; charging: boolean }> };
    nav.getBattery?.()
      .then((b) => {
        const upd = () => {
          const low = !b.charging && b.level < 0.2;
          this.quality.setFloor(low ? 2 : 0);
          this.pose?.setMaxSide(this.quality.current.inputMax);
          this.debug.power.battery = `${Math.round(b.level * 100)}%${b.charging ? ' charging' : ''}${low ? ' (saver)' : ''}`;
          this.syncQuality();
        };
        upd();
        b.addEventListener('levelchange', upd);
        b.addEventListener('chargingchange', upd);
      })
      .catch(() => {});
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
      if (gen === this.loopGen) this.frame(gen, now, this.clock!.source === 'timer' ? this.timerKey(v, now) : frameKey(v));
    });
  }

  /**
   * Frame key in timer mode: a hash of a tiny downscaled copy of the picture, so every rAF tick
   * with data counts as a frame only when the picture changed (no reliable frame signal on iOS).
   * Without data, or if reading pixels fails, the plain 30 Hz slot.
   */
  private timerKey(v: HTMLVideoElement, now: number): number {
    if (v.readyState < 2) return this.clock!.timerKey(now);
    try {
      const c = (this.keyCanvas ??= document.createElement('canvas'));
      c.width = 32;
      c.height = 18;
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(v, 0, 0, 32, 18);
      const px = g.getImageData(0, 0, 32, 18).data;
      let h = 0x811c9dc5;
      for (let i = 0; i < px.length; i++) if ((i & 3) !== 3) h = Math.imul(h ^ px[i], 0x01000193);
      return h >>> 0;
    } catch (e) {
      this.error(e);
      return this.clock!.timerKey(now);
    }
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
    const at = performance.now();
    d.camera.lastFrameAtMs = at;
    this.consumed.tick(at);
    d.camera.width = w;
    d.camera.height = h;
    if (this.paused) return;
    // adaptive quality: at stride > 1 the frames between pose calls are skipped entirely
    if (this.adaptive && !this.poseOverride && !this.quality.shouldRunPose(this.frameNo++)) return;
    // pose on the unmirrored frame
    let lms: Landmark[] | null;
    if (this.poseOverride) lms = this.poseOverride(video);
    else {
      let r;
      try {
        r = this.pose.detect(video, nowMs);
        this.detectFails = 0;
      } catch (e) {
        // keep the frame loop and the swing buffer going; say why pose has nothing
        const m = e instanceof Error ? e.message : String(e);
        d.pose.failures++;
        d.pose.error = `${this.pose.delegate} detect failed: ${m}`;
        this.error(e);
        // a GPU delegate that keeps failing (seen on WebKit): the CPU (WASM) delegate instead
        if (++this.detectFails === 3 && this.pose.delegate === 'GPU') {
          d.pose.error += '; switching to CPU';
          this.switchDelegate('CPU');
        }
        r = { landmarks: null, ms: 0 };
      }
      lms = r.landmarks;
      const ch = this.chooser!;
      const to = ch.record(r.ms);
      if (to) this.switchDelegate(to);
      if (this.adaptive) {
        const now = performance.now();
        // budget from the camera's rate: decoded frames, else the track's frame rate, else 30
        if (this.quality.record(now, r.ms, this.sourceFps || this.settingsFps || 30)) this.pose.setMaxSide(this.quality.current.inputMax);
        this.syncQuality();
      }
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
