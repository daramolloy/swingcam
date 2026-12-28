import { useCallback, useEffect, useRef, useState } from 'react';
import { openCamera, stopCamera } from './camera/camera.ts';
import { CLUBS } from './core/clubs.ts';
import { newRun, step as drillStep, type DrillId, type DrillRun, type DrillShot } from './core/drills.ts';
import type { Pt } from './core/homography.ts';
import { shotConfidence, type Confidence } from './core/quality.ts';
import type { Flight } from './core/rk4.ts';
import { solveCalibration } from './core/shot.ts';
import { Engine } from './engine/engine.ts';
import { chime, unlockAudio } from './engine/chime.ts';
import { MatController, type MatStatus } from './engine/matController.ts';
import { processShot, type Shot } from './engine/shotPipeline.ts';
import { buildSession, canvasImage, download, sessionFileBlob } from './diag/sessionRecorder.ts';
import { summarizeShot, type Summary } from './diag/sessionFile.ts';
import type { SessionData } from './engine/analyze.ts';
import { SwingSession, type ShotCapture } from './engine/session.ts';
import type { Landmark } from './pose/pose.ts';
import { saveDrillRun } from './store/drills.ts';
import { addShot, deleteShot } from './store/history.ts';
import { deleteAllData } from './store/wipe.ts';
import { loadSettings, saveSettings, type Settings } from './store/settings.ts';
import { MatEditor } from './ui/MatEditor.tsx';
import { HistoryView } from './ui/HistoryView.tsx';
import { SettingsView } from './ui/SettingsView.tsx';
import { ShotPanel } from './ui/ShotPanel.tsx';
import { GsproView } from './ui/GsproView.tsx';
import { openConnectShot, relayUrl } from './bridge/openConnect.ts';
import { RelayClient, loadBridge, saveBridge, servedByRelay, type BridgeSettings, type RelayStatus } from './bridge/relayClient.ts';
import { DEMO_SETTINGS, demoClipUrl, demoSupported } from './engine/demo.ts';
import { BigResults } from './ui/BigResults.tsx';
import { detectDevice, profileFor, type Profile } from './device/caps.ts';
import { Speaker, shotCallout } from './device/speech.ts';
import { ScreenWake } from './device/power.ts';
import { hasInstallPrompt, installHint, onPwaChange, promptInstall } from './device/pwa.ts';
import { DrillHud, DrillsView } from './ui/v2/DrillsView.tsx';
import { isOnboarded, Onboarding, setOnboarded, type FrameCheck } from './ui/v2/Onboarding.tsx';
import { ShotHud } from './ui/v2/ShotHud.tsx';
import { StatsView } from './ui/v2/StatsView.tsx';
import { MatDebugOverlay, MatDebugPanel } from './ui/MatDebugView.tsx';
import { learnColor } from './vision/matColor.ts';
import type { FitDebug } from './vision/matFit.ts';
import { buildDiagnostics, shareOrDownload } from './diag/diagnostics.ts';
import { onUpdateStatus } from './pwa/updateStatus.ts';
import { versionLabel } from './version.ts';
import { PipelineView } from './ui/PipelineView.tsx';
import { HealthCard, HealthChip } from './ui/v2/HealthCard.tsx';
import { healthRows, healthSummary, type HealthAction, type HealthRow } from './core/health.ts';
import { PlacementCheck } from './core/placement.ts';
import type { StageId } from './debug/pipeline.ts';
import { liveInput, swingInput } from './debug/capture.ts';
import type { PipelineInput } from './debug/pipeline.ts';

/** Shots from this app start on count as the session. */
const SESSION_START = Date.now();

type Side = 'shot' | 'history' | 'settings' | 'stats' | 'drills' | 'gspro' | null;

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLDivElement>(null);
  const hintRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const sessionRef = useRef<SwingSession | null>(null);
  const matRef = useRef<MatController>(new MatController());
  const lastSessionRef = useRef<{ data: SessionData; summary: Summary } | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const shotsRef = useRef(0);
  // "Not a swing": the history key of each saved shot (or a pending discard while it is being
  // saved) and the drill run before the shot counted
  const shotKeysRef = useRef(new Map<number, IDBValidKey>());
  const discardRef = useRef(new Set<number>());
  const drillUndoRef = useRef<{ n: number; run: DrillRun } | null>(null);
  // written by the frame loop, read by the setup guide on a timer (no per-frame React)
  const frameCheckRef = useRef<FrameCheck>({ person: false, fullBody: false, fps: 0 });
  const [settings, setSettingsState] = useState<Settings>(loadSettings);
  const settingsRef = useRef(settings);
  const [status, setStatus] = useState<'off' | 'starting' | 'live' | 'error'>('off');
  const [error, setError] = useState('');
  const [shot, setShot] = useState<Shot | null>(null);
  const [confidence, setConfidence] = useState<Confidence | null>(null);
  const [history, setHistory] = useState<Flight[]>([]);
  const [showShot, setShowShot] = useState(false);
  const [matStatus, setMatStatus] = useState<MatStatus | null>(null);
  const [editMat, setEditMat] = useState(false);
  const matToolsRef = useRef(false);
  const [videoSize, setVideoSize] = useState({ w: 0, h: 0 });
  const [side, setSide] = useState<Side>(null);
  const [saved, setSaved] = useState(0);
  const [shotCount, setShotCount] = useState(0);
  const [guide, setGuide] = useState<'guided' | 'returning' | null>(() => (isOnboarded() ? 'returning' : 'guided'));
  const [guideKey, setGuideKey] = useState(0);
  const [drill, setDrill] = useState<DrillRun | null>(null);
  const drillRef = useRef<{ run: DrillRun; saved: boolean } | null>(null);
  const [drillsSaved, setDrillsSaved] = useState(0);
  // demo mode: the bundled synthetic clip instead of the camera (visitors without one)
  const demoRef = useRef(false);
  const [demo, setDemo] = useState(false);
  // GSPro bridge (relay/swingcam_relay.py)
  const relayRef = useRef<RelayClient | null>(null);
  const [bridge, setBridgeState] = useState<BridgeSettings>(loadBridge);
  const [viaRelay, setViaRelay] = useState(false);
  const [relayStatus, setRelayStatus] = useState<RelayStatus>({ state: 'off', gspro: false, lastShot: 0, error: '', lastReply: '' });
  /** Settings the pipeline sees: in demo mode the clip's own mat, golfer and no calibration. */
  const pipelineSettings = (): Settings => (demoRef.current ? { ...settingsRef.current, ...DEMO_SETTINGS } : settingsRef.current);
  // device and browser, read once
  const [caps] = useState(detectDevice);
  const profileRef = useRef<Profile | null>(null);
  const speakerRef = useRef<Speaker | null>(null);
  const wakeRef = useRef(new ScreenWake());
  const [mirror, setMirror] = useState(settings.camera !== 'rear');
  const [cameraNote, setCameraNote] = useState('');
  const [big, setBig] = useState<Shot | null>(null);
  const [, setPwaTick] = useState(0);
  const [matDebugOpen, setMatDebugOpen] = useState(false);
  const [matDebug, setMatDebug] = useState<FitDebug | null>(null);
  const [learning, setLearning] = useState(false);
  const [updateStatus, setUpdateStatus] = useState('');
  const [diag, setDiag] = useState<{ msg: string; file?: File } | null>(null);
  const lastImageRef = useRef<ImageData | null>(null);
  const [cvReady, setCvReady] = useState(false);
  const [pipelineOpen, setPipelineOpen] = useState(false);
  const [pipelineStage, setPipelineStage] = useState<StageId | null>(null);
  // health: one chip in the top bar, one card with a row per part (refreshed every second)
  const [healthOpen, setHealthOpen] = useState(false);
  const [health, setHealth] = useState<HealthRow[]>([]);
  const lumaCanvas = useRef<HTMLCanvasElement | null>(null);
  // face-on or down the target line, from the last seconds of pose and the mat fit
  const placementRef = useRef(new PlacementCheck());
  const shotRef = useRef<Shot | null>(null);
  shotRef.current = shot;

  function pipelineCtx() {
    const engine = engineRef.current, session = sessionRef.current, video = videoRef.current;
    if (!engine || !session || !video) return null;
    // the settings the pipeline really ran with (in the demo: the clip's own mat and golfer)
    return { engine, session, video, settings: pipelineSettings(), shot: shotRef.current, track: streamRef.current?.getVideoTracks()[0] ?? null };
  }
  const getLive = (): PipelineInput | null => { const c = pipelineCtx(); return c ? liveInput(c) : null; };
  const getSwing = (): PipelineInput | null => { const c = pipelineCtx(); return c && c.shot ? swingInput({ ...c, shot: c.shot }) : null; };

  function openPipeline(stage: StageId | null = null) {
    setPipelineStage(stage);
    setPipelineOpen(true);
    setSide(null);
    setHealthOpen(false);
    // OpenCV for the mat and divot stages, also when the camera is off (replaying a file)
    matRef.current.init().then(() => setCvReady(true), (e) => setError(String(e)));
  }

  useEffect(() => onUpdateStatus((st) => setUpdateStatus(st)), []);

  /** Mean brightness of the picture from a 32x18 copy (about 1 ms, once a second). */
  function pictureLuma(): number | null {
    const v = videoRef.current;
    if (!v || !v.videoWidth || status !== 'live') return null;
    const c = (lumaCanvas.current ??= document.createElement('canvas'));
    c.width = 32;
    c.height = 18;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(v, 0, 0, 32, 18);
    const d = ctx.getImageData(0, 0, 32, 18).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    return sum / (d.length / 4);
  }

  useEffect(() => {
    const tick = () => {
      const d = engineRef.current?.debug;
      const m = matRef.current.status;
      const live = status === 'live' && !!d;
      const rows = healthRows({
        live,
        camera: {
          fps: d?.camera.fps ?? 0, frames: d?.camera.frames ?? 0, width: d?.camera.width ?? 0, height: d?.camera.height ?? 0,
          lastFrameAgeMs: d?.camera.lastFrameAtMs != null ? performance.now() - d.camera.lastFrameAtMs : d?.video.lastFrameAgeMs ?? null, videoState: d?.video.state ?? '', paused: !!d?.video.paused && live,
        },
        pose: { delegate: d?.pose.delegate ?? '', ms: d?.pose.ms ?? 0, frames: d?.pose.frames ?? 0, detected: d?.pose.detected ?? 0, error: d?.pose.error ?? '' },
        mat: { mode: pipelineSettings().matMode, cvReady: !!matRef.current.cv, fit: !!m.fit, source: m.source, warning: m.warning, notice: m.notice, reason: m.reason, pxPerCm: m.fit?.pxPerCm ?? null },
        luma: live ? pictureLuma() : null,
        placement: live ? placementNow() : undefined,
        flow: live ? d!.flow ?? null : null,
        version: versionLabel(),
      });
      setHealth((prev) => (JSON.stringify(prev) === JSON.stringify(rows) ? prev : rows));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  /** the placement verdict; also written to the setup guide's frame check */
  function placementNow() {
    const m = matRef.current.status;
    const v = placementRef.current.verdict(pipelineSettings().matMode === 'mat' && m.fit ? m.fit.corners : null);
    const fc = frameCheckRef.current;
    fc.placement = v.verdict;
    fc.placementReason = v.reason;
    return v;
  }

  function healthAction(kind: HealthAction, row: HealthRow) {
    if (kind === 'resume') engineRef.current?.resume();
    else if (kind === 'refit') resetMat();
    else openPipeline(row.stage ?? null);
  }

  /** The current camera frame, full resolution, unmirrored (null before the camera runs). */
  function grabFrame(): ImageData | null {
    const v = videoRef.current, session = sessionRef.current;
    if (!v || !session || !v.videoWidth) return null;
    const img = session.still(v, performance.now() / 1000).image;
    lastImageRef.current = img;
    return img;
  }

  function refreshMatDebug() {
    const img = grabFrame();
    if (img) setMatDebug(matRef.current.debugFit(img));
  }

  // Mat debug runs the auto fit live (about 1.5 times a second) only while it is open
  useEffect(() => {
    if (!matDebugOpen || status !== 'live') return;
    refreshMatDebug();
    const id = setInterval(refreshMatDebug, 700);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matDebugOpen, status]);

  function resetMat() {
    setSettings({ manualCorners: null });
    setEditMat(false);
    const st = matRef.current.reset(grabFrame());
    setMatStatus({ ...st });
    if (matDebugOpen) setMatDebug(matRef.current.lastDebug);
  }

  function learnAt(pt: Pt) {
    const img = lastImageRef.current ?? grabFrame();
    setLearning(false);
    if (!img) return;
    const color = learnColor(img, pt.x, pt.y);
    setSettings({ matColor: color });
    setMatDebug(matRef.current.debugFit(img));
  }

  async function saveDiagnostics(pipeline?: PipelineInput | null) {
    setDiag({ msg: 'Building diagnostics…' });
    try {
      // a Pipeline snapshot goes in too (with the last swing), so every stage can be replayed
      let snap = pipeline ?? null;
      if (snap === null) {
        try {
          snap = getLive();
        } catch {
          snap = null;
        }
      }
      const frame = grabFrame();
      const mat = matRef.current;
      const dbg = frame && mat.cv ? mat.debugFit(frame) : mat.lastDebug;
      const { file } = await buildDiagnostics({
        engine: engineRef.current?.debug ?? null,
        probeText: probeRef.current?.textContent ?? '',
        settings: settingsRef.current,
        mat: mat.status,
        matDebug: dbg,
        frame,
        track: streamRef.current?.getVideoTracks()[0] ?? null,
        pipeline: snap,
      });
      await deliver(file);
    } catch (e) {
      setDiag({ msg: `Diagnostics failed: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  async function deliver(file: File) {
    const how = await shareOrDownload(file);
    if (how === 'needs-tap') setDiag({ msg: 'Diagnostics ready.', file });
    else setDiag({ msg: how === 'shared' ? `Shared ${file.name}` : how === 'downloaded' ? `Saved ${file.name}` : 'Share cancelled.', file: how === 'cancelled' ? file : undefined });
    (window as unknown as { __swingcamDiag?: string }).__swingcamDiag = how;
  }

  function setSettings(patch: Partial<Settings>) {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettingsState(next);
    saveSettings(next);
    const ps = pipelineSettings();
    matRef.current.configure(ps.matWidthCm, ps.matDepthCm, ps.ballLineCm, ps.manualCorners, ps.matMode, ps.customMat, ps.matColor);
    if (patch.manualCorners) setMatStatus({ ...matRef.current.status });
    if (patch.handedness && !demoRef.current) sessionRef.current?.setHandedness(next.handedness);
    if (patch.swingSensitivity) sessionRef.current?.setSensitivity(next.swingSensitivity);
  }

  function onShot(c: ShotCapture) {
    // one-shot pipeline, off the frame callback
    setTimeout(() => {
      const s = processShot(++shotsRef.current, c, matRef.current, pipelineSettings());
      // to GSPro through the relay (demo shots too, so the bridge can be tried without a camera)
      const relay = relayRef.current;
      if (relay) {
        try {
          relay.send(openConnectShot(s.model.launch.launch, s.model.launch.clubSpeedMps, s.n));
          relay.ready(true, false);
        } catch (e) {
          console.warn('gspro', e);
        }
      }
      // keep the shot as a session file the user can save (regression tests from real swings)
      try {
        const st = pipelineSettings(), ses = sessionRef.current, m = matRef.current;
        if (ses && c.before) {
          const data = buildSession(c, ses.log, { handedness: st.handedness, heightCm: st.heightCm, club: st.club, ballLineCm: st.ballLineCm, matWidthCm: st.matWidthCm, matDepthCm: st.matDepthCm, matMode: st.matMode, calibration: st.calibration[st.club] ?? 1, exposureS: st.exposureS }, c.before.image.width / c.before.image.height, m.customMat, m.status.source === 'manual' && m.status.fit ? m.status.fit.corners : null, canvasImage);
          lastSessionRef.current = { data, summary: summarizeShot(s.analysis, m.status.fit?.pxPerCm ?? null) };
        }
      } catch (e) {
        console.warn('session capture failed', e);
      }
      const eng = engineRef.current!;
      const dbg = eng.debug as unknown as { shots: unknown[] };
      (dbg.shots ??= []).push(debugShot(s));
      const f = s.model.flight, l = s.model.launch, d = s.divot;
      const mat = matRef.current.status;
      const conf = shotConfidence({
        divotFound: !!d?.found,
        speedSource: s.model.speedSource,
        speedSightings: s.speedSightings,
        matSource: mat.fit && mat.source !== 'none' ? mat.source : null,
        fps: eng.debug.camera.fps || eng.settingsFps || 0,
        tempo: s.tempo,
      });
      setShot((prev) => {
        if (prev) setHistory((h) => [...h, prev.model.flight].slice(-20));
        return s;
      });
      setConfidence(conf);
      setShotCount(shotsRef.current);
      setShowShot(true);
      // open the shot panel, unless a drill is running (keep the camera in view) or the user has
      // another panel open (a shot must not pull Settings or Stats away mid-tap)
      // nor while the mat tools are open (the user is tapping or dragging on the picture)
      if (!drillRef.current && !matToolsRef.current) setSide((cur) => (cur === null || cur === 'shot' ? 'shot' : cur));
      // rear camera mode: big results and a spoken callout (the golfer is 2-3 m from the screen)
      if (profileRef.current?.bigResults) setBig(s);
      speakerRef.current?.say(shotCallout({ carryM: s.model.flight.carryM, offlineM: s.model.flight.offlineM, tempo: s.tempo }, settingsRef.current.units), true);
      if (demoRef.current) return; // demo shots are not the visitor's: keep them out of drills and history
      const ds: DrillShot = { lowPointCm: d?.found ? d.lowPointCm! : null, tempo: s.tempo, shape: l.shape, swayHeadCm: s.swayHeadCm, carryM: f.carryM };
      const cur = drillRef.current;
      if (cur && !cur.run.done) {
        drillUndoRef.current = { n: s.n, run: cur.run };
        const run = drillStep(cur.run, ds);
        drillRef.current = { run, saved: cur.saved };
        if (run.done && !cur.saved) {
          saveDrillRun(run);
          drillRef.current.saved = true;
          setDrillsSaved((n) => n + 1);
        }
        setDrill(run);
      }
      addShot({
        at: s.at, club: s.model.club.id, carryM: f.carryM, offlineM: f.offlineM, apexM: f.apexM, tempo: s.tempo,
        clubSpeedMps: l.clubSpeedMps, ballSpeedMps: l.launch.ballSpeedMps,
        lowPointCm: d?.found ? d.lowPointCm! : null, pathDeg: d?.found ? d.pathDeg! : null, faceDeg: d?.found ? d.faceDeg! : null,
        strike: l.strike, speedSource: s.model.speedSource,
        shape: l.shape, swayHeadCm: s.swayHeadCm, confidence: conf.score,
      })
        .then((key) => {
          if (discardRef.current.delete(s.n)) return deleteShot(key);
          shotKeysRef.current.set(s.n, key);
        })
        .then(() => setSaved((n) => n + 1))
        .catch((e) => console.warn('history', e));
    }, 0);
  }

  /** "Not a swing" on the result: drop the shot from history (and the drill), back to READY. */
  function notASwing() {
    const cur = shot;
    sessionRef.current?.notASwing();
    if (cur) {
      const key = shotKeysRef.current.get(cur.n);
      shotKeysRef.current.delete(cur.n);
      if (key !== undefined) deleteShot(key).then(() => setSaved((n) => n + 1)).catch((e) => console.warn('history', e));
      else if (!demoRef.current) discardRef.current.add(cur.n); // still being saved: delete it when it lands
      const undo = drillUndoRef.current, d = drillRef.current;
      if (undo && undo.n === cur.n && d && !d.saved) {
        drillRef.current = { run: undo.run, saved: false };
        setDrill(undo.run);
      }
      drillUndoRef.current = null;
    }
    lastSessionRef.current = null;
    setShot(null);
    setConfidence(null);
    setShowShot(false);
    setBig(null);
    setSide((s) => (s === 'shot' ? null : s));
    speakerRef.current?.say('Shot discarded. Address the ball when ready.', true);
  }

  async function start(asDemo = false) {
    setStatus('starting');
    unlockAudio();
    demoRef.current = asDemo;
    setDemo(asDemo);
    // the setup guide is for the visitor's own camera, not the synthetic clip (and stays unfinished)
    if (asDemo) setGuide(null);
    const s0 = settingsRef.current;
    const profile = profileFor(caps, s0.camera);
    profileRef.current = profile;
    // iOS: speech must start inside this tap
    const speaker = new Speaker();
    speaker.enabled = profile.callouts && s0.callouts;
    speaker.unlock();
    speakerRef.current = speaker;
    // iOS WebKit: a play() inside the tap marks the element as started by the user, so the
    // camera stream set a moment later may play (the empty element's play() itself just fails)
    videoRef.current?.play().catch(() => {});
    try {
      const params = new URLSearchParams(location.search);
      const clip = params.get('clip') ?? (asDemo ? demoClipUrl(videoRef.current!) : null);
      let info;
      if (clip) {
        // test clip, stepped frame by frame (see Engine.stepLoop)
        const v = videoRef.current!;
        v.muted = true;
        // stepped by seeking: it must not play by itself (the element has autoPlay for the camera)
        v.autoplay = false;
        v.removeAttribute('autoplay');
        // a blob URL is always seekable (a plain response without byte ranges may not be)
        v.src = URL.createObjectURL(await (await fetch(clip)).blob());
        await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error('could not load the clip')); });
        v.pause();
        info = { width: v.videoWidth, height: v.videoHeight, requestedFps: 0, settingsFps: Number(params.get('clipfps') ?? 30), label: 'clip', facing: profile.mirror ? 'user' : 'environment', attempts: 0, note: '' };
      } else {
        // phones and tablets: portrait first (a standing golfer, head to feet); laptops keep landscape
        const cam = await openCamera(videoRef.current!, { camera: s0.camera, width: profile.width, height: profile.height, fps: profile.requestFps, os: caps.os, portrait: caps.mobile });
        streamRef.current = cam.stream;
        info = cam.info;
      }
      // the facing actually delivered decides the mirroring (a laptop webcam reports none: mirror)
      setMirror(info.facing !== 'environment');
      setCameraNote(info.note);
      setVideoSize({ w: info.width, h: info.height });
      const eng = new Engine({ video: videoRef.current!, overlay: overlayRef.current!, probe: probeRef.current!, badge: badgeRef.current!, hint: hintRef.current ?? undefined }, { caps, profile });
      eng.settingsFps = info.settingsFps;
      Object.assign(eng.debug.camera, { facing: info.facing, attempts: info.attempts, label: info.label });
      if (clip) eng.stepFps = info.settingsFps;
      if (asDemo) {
        // loop the clip forever at its real speed
        eng.stepLoops = Infinity;
        eng.stepRealtime = true;
      }
      engineRef.current = eng;
      const mat = matRef.current;
      const s = pipelineSettings();
      mat.configure(s.matWidthCm, s.matDepthCm, s.ballLineCm, s.manualCorners, s.matMode, s.customMat, s.matColor);
      mat.onChange = (st) => {
        setMatStatus({ ...st });
        (eng.debug as unknown as { mat: unknown }).mat = st.fit ? { corners: st.fit.corners, source: st.source, warning: st.warning, pxPerCm: st.fit.pxPerCm, fitMs: st.fitMs } : null;
      };
      const session = new SwingSession(
        eng,
        {
          onShot,
          onAddress: (still) => {
            setBig(null);
            if (settingsRef.current.chime) chime();
            relayRef.current?.ready(true, true);
            mat.refit(still.image);
          },
        },
        s.handedness,
        { replaySeconds: profile.replaySeconds, cameraFps: info.settingsFps, sensitivity: s.swingSensitivity },
      );
      sessionRef.current = session;
      eng.onFrame(() => mat.draw(eng.overlayCtx));
      // with the mat found, the address spot is certain and the impact check can be tight
      eng.onFrame(() => session.setMatLocked(!!mat.status.fit));
      // the setup guide's frame check: plain writes to a ref, nothing else
      eng.onFrame((f) => {
        const fc = frameCheckRef.current;
        fc.person = !!f.landmarks;
        fc.fullBody = !!f.landmarks && fullBody(f.landmarks);
        fc.mat = pipelineSettings().matMode === 'noMat' || !!mat.status.fit;
        placementRef.current.push(f.tS, f.landmarks, f.w / f.h);
        fc.fps = eng.debug.camera.fps || eng.settingsFps || 0;
      });
      // keep looking for the mat while it is not found
      let lastTry = 0;
      eng.onFrame((f) => {
        if (mat.cv && mat.enabled && !mat.status.fit && f.tS - lastTry > 2) {
          lastTry = f.tS;
          mat.refit(session.still(f.video, f.tS).image, true);
        }
      });
      await eng.start();
      // OpenCV.js (13 MB) loads in the background; the mat is fitted once it is ready
      mat.init().then(() => setCvReady(true), (e) => setError(String(e)));
      setStatus('live');
      document.body.dataset.ready = '1';
      void wakeRef.current.acquire().then(() => (eng.debug.power.wakeLock = wakeRef.current.state));
      if (info.facing === 'environment') speaker.say('Rear camera ready. Step back and address the ball.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus('error');
    }
  }

  function calibrate(carryM: number) {
    if (!shot) return;
    const s = settingsRef.current;
    if (demoRef.current) return; // calibrating on the synthetic clip would skew the visitor's clubs
    const k = solveCalibration(shot.model.club, shot.model.rawSpeedMps, shot.divot, shot.handedness, carryM);
    setSettings({ calibration: { ...s.calibration, [shot.model.club.id]: k } });
  }

  function lockMat() {
    const fit = matRef.current.status.fit;
    if (fit && videoSize.w) setSettings({ manualCorners: { w: videoSize.w, h: videoSize.h, corners: fit.corners.map((p) => ({ ...p })) } });
  }

  function startDrill(id: DrillId) {
    endDrill();
    const run = newRun(id, Date.now());
    drillRef.current = { run, saved: false };
    setDrill(run);
    setSide(null);
  }

  function endDrill() {
    const cur = drillRef.current;
    if (cur && !cur.saved && cur.run.results.length > 0) {
      saveDrillRun(cur.run);
      setDrillsSaved((n) => n + 1);
    }
    drillRef.current = null;
    setDrill(null);
  }

  const finishGuide = useCallback(() => {
    // the demo walks the guide on the synthetic clip: that is not the visitor's own setup
    if (!demoRef.current) setOnboarded(true);
    setGuide(null);
  }, []);

  function rerunGuide() {
    setOnboarded(false);
    setGuide('guided');
    setGuideKey((k) => k + 1);
    setSide(null);
  }

  // GSPro bridge: connect when this page is served by the relay, or when a relay address is set
  function setBridge(b: BridgeSettings) {
    setBridgeState(b);
    saveBridge(b);
  }
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const served = await servedByRelay();
      if (cancelled) return;
      setViaRelay(served);
      relayRef.current?.close();
      relayRef.current = null;
      if (!served && !(bridge.enabled && bridge.url)) return;
      const c = new RelayClient(relayUrl(location.href, served ? null : bridge.url));
      c.onChange = (st) => setRelayStatus(st);
      relayRef.current = c;
      c.connect();
    })();
    return () => {
      cancelled = true;
      relayRef.current?.close();
      relayRef.current = null;
    };
  }, [bridge.enabled, bridge.url]);

  useEffect(() => {
    // ?demo=1: start the demo straight away (a link for visitors)
    if (new URLSearchParams(location.search).get('demo') !== '1' || demoAutostarted) return;
    demoAutostarted = true; // once, also under StrictMode's double effects
    void start(true);
  }, []);

  useEffect(() => {
    // iOS pauses the camera video when the page is hidden; resume when it comes back
    // hidden: pause pose (battery); visible again: resume the video and re-take the wake lock
    const onVis = () => {
      const hidden = document.visibilityState === 'hidden';
      engineRef.current?.setPaused(hidden);
      if (!hidden && engineRef.current) {
        engineRef.current.resume();
        void wakeRef.current.acquire();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    const offPwa = onPwaChange(() => setPwaTick((n) => n + 1));
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      offPwa();
      wakeRef.current.release();
      sessionRef.current?.dispose();
      engineRef.current?.stop();
      stopCamera(streamRef.current);
    };
  }, []);

  const corners: Pt[] | null = matStatus?.fit?.corners ?? (videoSize.w ? defaultCorners(videoSize.w, videoSize.h) : null);
  const units = settings.units;
  const toggle = (s: Exclude<Side, null>) => setSide(side === s ? null : s);
  const showGuide = guide !== null || status !== 'live';
  // the mat tools need the bottom of the picture (where the mat is) free
  const matTools = editMat || matDebugOpen;
  matToolsRef.current = matTools;
  // a shot found while the Pipeline was open must not cover the mat when the corners or mat tools open
  useEffect(() => { if (matTools) setSide((cur) => (cur === 'shot' ? null : cur)); }, [matTools]);

  return (
    <div className="fixed inset-0 bg-black text-ink overflow-hidden">
      {/* mirrored preview: video and overlay flip together; processing uses the unmirrored frame */}
      <div data-testid="preview" className="absolute inset-0" style={{ transform: mirror ? 'scaleX(-1)' : 'none' }}>
        {/* rendered (not display:none) and muted + playsInline + autoPlay: iOS WebKit only delivers frames to a playing, rendered inline video */}
        <video ref={videoRef} className="absolute inset-0 w-full h-full object-contain" playsInline muted autoPlay />
        <canvas ref={overlayRef} className="absolute inset-0 w-full h-full object-contain pointer-events-none" />
        {matDebugOpen && <MatDebugOverlay debug={matDebug} w={videoSize.w} h={videoSize.h} learning={learning} onTap={learnAt} />}
        {editMat && corners && (
          <MatEditor w={videoSize.w} h={videoSize.h} corners={corners} onChange={(c) => setSettings({ manualCorners: { w: videoSize.w, h: videoSize.h, corners: c } })}
            onTap={(p) => {
              // custom mat: learn the colour under the tap from the current frame
              const ses = sessionRef.current, v = videoRef.current;
              if (!ses || !v) return;
              if (matRef.current.learnFromTap(ses.still(v, performance.now() / 1000).image, p.x, p.y)) setSettings({ customMat: matRef.current.customMat });
            }} />
        )}
      </div>
      {/* launch-monitor vignette so the numbers read on any background */}
      <div aria-hidden="true" className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_center,transparent_55%,rgb(10_16_32/0.55))]" />
      {status !== 'live' && <div aria-hidden="true" className="absolute inset-0 bg-bg bg-[radial-gradient(ellipse_at_50%_-10%,rgb(45_212_191/0.16),transparent_60%)]" />}

      {/* top bar: brand, state badge, mat, navigation; second row: clubs */}
      <header data-testid="topbar" className="absolute z-20 top-0 inset-x-0 px-2 sm:px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 space-y-2 bg-gradient-to-b from-bg/85 to-transparent">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 shrink-0" aria-label="swingcam">
            <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="var(--accent)" strokeWidth="2" /><path d="M4 17c5-1 10-6 15-13" stroke="var(--accent)" strokeWidth="2" fill="none" strokeLinecap="round" style={{ filter: 'drop-shadow(0 0 4px rgb(45 212 191 / .8))' }} /></svg>
            <span className="hidden sm:inline font-semibold tracking-tight">swingcam</span>
          </div>
          <div ref={badgeRef} data-testid="badge" role="status" aria-live="polite" className="px-3 h-8 inline-flex items-center rounded-full bg-white/15 backdrop-blur font-mono text-sm font-bold tracking-wider shrink-0">
            READY
          </div>
          {/* what the badge is waiting for, in words (written by the session, no React per frame) */}
          <div ref={hintRef} data-testid="state-hint" className={`absolute left-2 sm:left-3 top-full -mt-1 max-w-[min(26rem,calc(100%-1rem))] px-2 py-0.5 rounded-md bg-bg/80 text-[13px] font-medium text-ink truncate pointer-events-none empty:hidden ${status === 'live' ? '' : 'hidden'}`} />
          <div className="flex-1" />
          <nav data-testid="nav" aria-label="Main" className="flex items-center gap-1 shrink-0">
            {hasInstallPrompt() && (
              <button data-testid="install-button" className="btn btn-primary h-9 min-h-9 text-sm" onClick={() => void promptInstall()}>Install</button>
            )}
            <NavButton id="pipeline" label="Pipeline" active={pipelineOpen} onClick={() => openPipeline()} icon={<><path d="M12 3l9 5-9 5-9-5 9-5z" /><path d="M3 13l9 5 9-5" /></>} />
            <NavButton id="stats" label="Stats" active={side === 'stats'} onClick={() => toggle('stats')} icon={<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />} />
            <NavButton id="drills" label="Drills" active={side === 'drills'} onClick={() => toggle('drills')} icon={<><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /></>} />
            <NavButton id="history" label="History" active={side === 'history'} onClick={() => toggle('history')} icon={<><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></>} />
            <NavButton
              id="gspro"
              label={`GSPro${relayStatus.state === 'connected' ? (relayStatus.gspro ? ' ✓' : ' …') : ''}`}
              active={side === 'gspro'}
              // opens (its panel has Close): a shot does not take over an open panel, so a toggle
              // here would close the bridge status the user came to check
              onClick={() => setSide('gspro')}
              icon={<><path d="M5 21V4" /><path d="M5 4l11 4-11 4" /><circle cx="17" cy="19" r="2" /></>}
              dot={relayStatus.state === 'connected' ? (relayStatus.gspro ? 'ok' : 'wait') : undefined}
            />
            <NavButton id="settings" label="Settings" active={side === 'settings'} onClick={() => toggle('settings')} icon={<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>} />
          </nav>
        </div>
        <div className="flex gap-1 items-center max-w-full">
        {/* health: one chip, first in the second row (the first row is full on a phone) */}
        <HealthChip level={healthSummary(health)} open={healthOpen} onClick={() => setHealthOpen((o) => !o)} />
        {demo && status === 'live' && (
          // in the top bar (second row), so the setup card and the shot HUD never cover it
          <div
            data-testid="demo-banner"
            role="status"
            title="A rendered, synthetic golfer and mat run through the full pipeline (pose, swing timing, mat, divot, flight). Not a real swing; these shots are not saved."
            className="chip shrink-0 min-h-8 gap-1.5 border border-accent/50 text-xs"
          >
            <span className="font-mono font-semibold text-accent">DEMO</span>
            <span className="text-ink-2 whitespace-nowrap">synthetic swing, not saved</span>
            <button data-testid="demo-pipeline" className="underline text-accent whitespace-nowrap" onClick={() => openPipeline()}>Stages</button>
            <button className="underline text-accent whitespace-nowrap" onClick={() => location.reload()}>My camera</button>
          </div>
        )}
        <div data-testid="clubs" role="group" aria-label="Club" className="flex gap-1 min-w-0 overflow-x-auto no-scrollbar max-sm:[mask-image:linear-gradient(to_right,black_88%,transparent)] max-sm:pr-6">
          {CLUBS.map((c) => (
            <button key={c.id} className="chip min-h-8 px-3 font-mono shrink-0" aria-pressed={settings.club === c.id} aria-label={c.name} onClick={() => setSettings({ club: c.id })}>
              {c.id}
            </button>
          ))}
        </div>
        </div>
      </header>

      <HealthCard
        open={healthOpen}
        level={healthSummary(health)}
        rows={health}
        probeRef={probeRef}
        probeInit={`${versionLabel()}\ncamera off · fps —`}
        onProbeTap={() => engineRef.current?.resume()}
        onAction={healthAction}
        onClose={() => setHealthOpen(false)}
      />
      {matDebugOpen && (
        <div className="absolute z-20 left-2 sm:left-3 top-[6.5rem] w-[min(46vw,460px)] portrait:w-auto portrait:right-2 max-h-[calc(100%-7rem)] overflow-y-auto scroll-thin">
          <MatDebugPanel
            debug={matDebug}
            learning={learning}
            cvReady={cvReady}
            onLearn={() => setLearning(!learning)}
            onCorners={() => { setMatDebugOpen(false); setEditMat(true); }}
            onReset={resetMat}
            onSave={() => void saveDiagnostics()}
            onClose={() => { setMatDebugOpen(false); setLearning(false); }}
          />
        </div>
      )}
      {diag && (
        <div data-testid="diag-status" role="status" className="fixed z-40 bottom-20 left-1/2 -translate-x-1/2 w-max max-w-[calc(100%-1rem)] flex items-center gap-2 px-3 py-2 rounded-xl panel text-xs">
          <span>{diag.msg}</span>
          {diag.file && <button className="btn btn-primary h-8 min-h-8 text-xs" onClick={() => deliver(diag.file!)}>Share file</button>}
          <button className="btn btn-icon h-8 min-h-8" aria-label="Close" onClick={() => setDiag(null)}>✕</button>
        </div>
      )}
      {editMat && (
        <div className="absolute z-20 left-1/2 -translate-x-1/2 top-[9rem] flex gap-2">
          <button className="btn btn-primary" onClick={() => setEditMat(false)}>Done</button>
          <button className="btn glass" onClick={resetMat}>Re-fit mat</button>
        </div>
      )}
      {updateStatus.startsWith('new version') && (
        <div data-testid="update-banner" role="status" className="absolute z-30 top-[max(0.5rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 flex items-center gap-2 px-3 h-9 rounded-full btn-primary text-sm font-semibold">
          {updateStatus === 'new version, reloading' ? 'New version, reloading…' : 'New version'}
          {updateStatus === 'new version, reload' && <button className="px-2 rounded-full bg-black/80 text-white" onClick={() => location.reload()}>Reload</button>}
        </div>
      )}

      {status === 'live' && videoSize.h > videoSize.w && (
        <div data-testid="portrait-note" className="absolute z-10 left-2 right-2 top-[9.5rem] mx-auto max-w-md px-3 py-1.5 rounded-xl glass text-xs text-ink-2">
          Portrait camera ({videoSize.w}×{videoSize.h}): good, you fit head to feet. Keep the whole mat in the picture (landscape works too).
        </div>
      )}
      {/* phones and tablets film a standing golfer best upright */}
      {status === 'live' && !demo && caps.mobile && videoSize.w > videoSize.h && (
        <div data-testid="rotate-note" role="status" className="absolute z-10 left-2 right-2 top-[9.5rem] mx-auto max-w-md px-3 py-2 rounded-xl bg-amber/95 text-[#1c1300] text-sm font-medium">
          Turn the {caps.os === 'ios' || caps.os === 'android' ? 'device' : 'camera'} upright (portrait): you fit head to feet with more detail. Landscape works, with less of you in the picture.
        </div>
      )}

      {status === 'live' && cameraNote && (
        <div data-testid="camera-note" role="status" className="absolute z-10 left-2 sm:left-3 top-[9.5rem] max-w-[min(22rem,calc(100%-1rem))] px-3 py-1.5 rounded-xl bg-amber/95 text-[#1c1300] text-xs font-medium">
          {cameraNote}
        </div>
      )}
      {big && <BigResults shot={big} units={units} onClose={() => setBig(null)} onNotASwing={notASwing} />}

      {drill && <DrillHud run={drill} onEnd={endDrill} />}

      {/* not while a setup card shows: both sit bottom-left */}
      {shot && confidence && !showGuide && !matTools && (
        <ShotHud shot={shot} units={units} confidence={confidence} onOpen={() => { setShowShot(true); setSide('shot'); }} onNotASwing={notASwing} />
      )}

      {side === 'shot' && shot && showShot && (
        <ShotPanel shot={shot} previous={history} units={units} confidence={confidence ?? undefined} onClose={() => { setShowShot(false); setSide(null); }} onCalibrate={calibrate} onNotASwing={notASwing} />
      )}
      {side === 'history' && <HistoryView units={units} refresh={saved} onClose={() => setSide(null)} />}
      {side === 'settings' && (
        <SettingsView
          s={settings}
          set={setSettings}
          onClose={() => setSide(null)}
          onMatDebug={status === 'live' ? () => { setSide(null); setMatDebugOpen(true); } : undefined}
          onSaveDiagnostics={() => void saveDiagnostics()}
          updateStatus={updateStatus}
          onRerunSetup={rerunGuide}
          onDeleteAll={() => {
            void deleteAllData().then((r) => {
              (window as unknown as { __swingcamDeleted?: unknown }).__swingcamDeleted = r;
              location.reload();
            });
          }}
          onSaveSession={() => {
            const l = lastSessionRef.current;
            if (l) download(sessionFileBlob(l.data, l.summary, 'app'));
          }}
        />
      )}
      {side === 'gspro' && (
        <div className="pop absolute z-20 right-2 sm:right-3 top-[6.5rem] w-[min(44vw,460px)] portrait:w-auto portrait:left-2 max-h-[calc(100%-7.5rem)] overflow-y-auto scroll-thin">
          <GsproView bridge={bridge} status={relayStatus} viaRelay={viaRelay} onChange={setBridge} onClose={() => setSide(null)} />
        </div>
      )}
      {side === 'stats' && <StatsView units={units} refresh={saved} sessionStart={SESSION_START} onClose={() => setSide(null)} />}
      {side === 'drills' && <DrillsView onStart={startDrill} onClose={() => setSide(null)} refresh={drillsSaved} />}

      {showGuide && (
        <Onboarding
          key={guideKey}
          guided={guide === 'guided'}
          status={status}
          error={error}
          onStart={() => void start(false)}
          canStart={hasCamera()}
          beforeStart={
            <>
              <div className="flex gap-2 mt-4" role="group" aria-label="Camera">
                {([['front', 'Front camera'], ['rear', 'Rear camera (best accuracy)']] as const).map(([k, label]) => (
                  <button
                    key={k}
                    data-testid={`camera-${k}`}
                    aria-pressed={settings.camera === k}
                    className="chip flex-1 justify-center min-h-10"
                    onClick={() => { setSettings({ camera: k }); setMirror(k !== 'rear'); }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {settings.camera === 'rear' && (
                <p className="mt-2 text-xs text-ink-3">Rear camera: higher resolution and the better lens. You will not see the screen, so results are spoken and shown large after each swing.</p>
              )}
              {!hasCamera() && (
                <p data-testid="no-camera" className="mt-4 text-amber text-sm">This browser has no camera access here. Watch the demo to see what swingcam does.</p>
              )}
            </>
          }
          frame={frameCheckRef}
          mat={matStatus}
          shots={shotCount}
          onLockMat={lockMat}
          onAdjustMat={() => setEditMat(true)}
          onFinish={finishGuide}
          cue={(text) => {
            if (settingsRef.current.chime) chime();
            speakerRef.current?.say(text, true);
          }}
          hidden={matTools}
          footer={
            <>
              {demoSupported() && (
                <button
                  data-testid="demo-button"
                  className={`btn w-full mt-2 h-12 ${hasCamera() ? '' : 'btn-primary'}`}
                  disabled={status === 'starting'}
                  onClick={() => void start(true)}
                >
                  {status === 'starting' && demo ? 'Loading the demo…' : 'Watch the demo (no camera needed)'}
                </button>
              )}
              {(() => {
                const h = installHint(caps, { standalone: caps.features.standalone, prompt: hasInstallPrompt() });
                return h.kind === 'manual' ? <p data-testid="install-hint" className="mt-2 text-xs text-ink-3">{h.text}</p> : null;
              })()}
              <button data-testid="start-pipeline" className="w-full mt-1 min-h-11 text-sm text-ink-3 hover:text-ink-2 underline-offset-2 hover:underline" onClick={() => openPipeline()}>
                For troubleshooting: replay a diagnostics file
              </button>
              <p data-testid="start-version" className="mt-3 text-[11px] text-ink-3 font-mono">{versionLabel()}{updateStatus ? ` · ${updateStatus}` : ''}</p>
            </>
          }
        />
      )}
      {pipelineOpen && (
        <PipelineView
          cv={cvReady ? matRef.current.cv : null}
          live={status === 'live'}
          hasSwing={!!shot}
          getLive={getLive}
          getSwing={getSwing}
          onSave={(inp) => void saveDiagnostics(inp)}
          onClose={() => setPipelineOpen(false)}
          initialStage={pipelineStage}
          onMatTools={status === 'live' ? () => { setPipelineOpen(false); setMatDebugOpen(true); } : undefined}
          onCorners={status === 'live' ? () => { setPipelineOpen(false); setEditMat(true); } : undefined}
        />
      )}
    </div>
  );
}

function NavButton({ id, label, icon, active, onClick, dot }: { id: string; label: string; icon: React.ReactNode; active: boolean; onClick: () => void; dot?: 'ok' | 'wait' }) {
  return (
    <button data-testid={`${id}-button`} className="btn btn-icon h-9 min-h-9 glass relative" aria-pressed={active} aria-label={label} onClick={onClick}>
      {dot && <span aria-hidden="true" className={`absolute top-1 right-1 w-2 h-2 rounded-full ${dot === 'ok' ? 'bg-accent' : 'bg-amber'}`} />}
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={active ? 'text-accent' : ''}>
        {icon}
      </svg>
      <span className="hidden lg:inline">{label}</span>
    </button>
  );
}

/** Head to feet inside the frame (normalised landmarks: nose 0, ankles 27 and 28). */
function fullBody(l: Landmark[]): boolean {
  const pts = [l[0], l[27], l[28]];
  return pts.every((p) => p && (p.visibility ?? 1) > 0.5 && p.y > 0.01 && p.y < 0.99 && p.x > 0.01 && p.x < 0.99);
}

/** Plain numbers for tests and debugging (window.__swingcam.shots). */
function debugShot(s: Shot) {
  const d = s.divot;
  return {
    n: s.n,
    tempo: s.tempo,
    backswingS: s.backswingS,
    downswingS: s.downswingS,
    swayHeadCm: s.swayHeadCm,
    divot: d ? { found: d.found, centroidCm: d.centroidCm, pathDeg: d.pathDeg, faceDeg: d.faceDeg, lowPointCm: d.lowPointCm, lengthCm: d.lengthCm } : null,
    club: s.model.club.id,
    speedSource: s.model.speedSource,
    speedSightings: s.speedSightings,
    speedMethod: s.analysis.speedMethod,
    streak: s.analysis.streak,
    mode: s.analysis.mode,
    clubSpeedMps: s.model.launch.clubSpeedMps,
    launch: s.model.launch.launch,
    strike: s.model.launch.strike,
    carryM: s.model.flight.carryM,
    offlineM: s.model.flight.offlineM,
  };
}

let demoAutostarted = false;

function hasCamera() {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;
}

function defaultCorners(w: number, h: number): Pt[] {
  return [
    { x: w * 0.28, y: h * 0.8 },
    { x: w * 0.72, y: h * 0.8 },
    { x: w * 0.75, y: h * 0.95 },
    { x: w * 0.25, y: h * 0.95 },
  ];
}
