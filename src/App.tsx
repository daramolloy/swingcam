import { useEffect, useRef, useState } from 'react';
import { openCamera, stopCamera } from './camera/camera.ts';
import { CLUBS } from './core/clubs.ts';
import type { Pt } from './core/homography.ts';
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
import { addShot } from './store/history.ts';
import { loadSettings, saveSettings, type Settings } from './store/settings.ts';
import { dist, offline, signed } from './ui/format.ts';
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
import { MatDebugOverlay, MatDebugPanel } from './ui/MatDebugView.tsx';
import { learnColor } from './vision/matColor.ts';
import type { FitDebug } from './vision/matFit.ts';
import { buildDiagnostics, shareOrDownload } from './diag/diagnostics.ts';
import { onUpdateStatus } from './pwa/updateStatus.ts';
import { versionLabel } from './version.ts';
import { PipelineView } from './ui/PipelineView.tsx';
import { liveInput, swingInput } from './debug/capture.ts';
import type { PipelineInput } from './debug/pipeline.ts';

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const sessionRef = useRef<SwingSession | null>(null);
  const matRef = useRef<MatController>(new MatController());
  const lastSessionRef = useRef<{ data: SessionData; summary: Summary } | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const shotsRef = useRef(0);
  const [settings, setSettingsState] = useState<Settings>(loadSettings);
  const settingsRef = useRef(settings);
  const [status, setStatus] = useState<'off' | 'starting' | 'live' | 'error'>('off');
  const [error, setError] = useState('');
  const [shot, setShot] = useState<Shot | null>(null);
  const [history, setHistory] = useState<Flight[]>([]);
  const [showShot, setShowShot] = useState(false);
  const [matStatus, setMatStatus] = useState<MatStatus | null>(null);
  const [editMat, setEditMat] = useState(false);
  const [videoSize, setVideoSize] = useState({ w: 0, h: 0 });
  const [side, setSide] = useState<'shot' | 'history' | 'settings' | 'gspro' | null>(null);
  const [saved, setSaved] = useState(0);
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
  const shotRef = useRef<Shot | null>(null);
  shotRef.current = shot;

  function pipelineCtx() {
    const engine = engineRef.current, session = sessionRef.current, video = videoRef.current;
    if (!engine || !session || !video) return null;
    return { engine, session, video, settings: settingsRef.current, shot: shotRef.current, track: streamRef.current?.getVideoTracks()[0] ?? null };
  }
  const getLive = (): PipelineInput | null => { const c = pipelineCtx(); return c ? liveInput(c) : null; };
  const getSwing = (): PipelineInput | null => { const c = pipelineCtx(); return c && c.shot ? swingInput({ ...c, shot: c.shot }) : null; };

  function openPipeline() {
    setPipelineOpen(true);
    setSide(null);
    // OpenCV for the mat and divot stages, also when the camera is off (replaying a file)
    matRef.current.init().then(() => setCvReady(true), (e) => setError(String(e)));
  }

  useEffect(() => onUpdateStatus((st) => setUpdateStatus(st)), []);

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
      const dbg = engineRef.current!.debug as unknown as { shots: unknown[] };
      (dbg.shots ??= []).push(debugShot(s));
      setShot((prev) => {
        if (prev) setHistory((h) => [...h, prev.model.flight].slice(-20));
        return s;
      });
      setShowShot(true);
      setSide('shot');
      // rear camera mode: big results and a spoken callout (the golfer is 2-3 m from the screen)
      if (profileRef.current?.bigResults) setBig(s);
      speakerRef.current?.say(shotCallout({ carryM: s.model.flight.carryM, offlineM: s.model.flight.offlineM, tempo: s.tempo }, settingsRef.current.units), true);
      if (demoRef.current) return; // demo shots are not the visitor's: keep them out of the history
      const f = s.model.flight, l = s.model.launch, d = s.divot;
      addShot({
        at: s.at, club: s.model.club.id, carryM: f.carryM, offlineM: f.offlineM, apexM: f.apexM, tempo: s.tempo,
        clubSpeedMps: l.clubSpeedMps, ballSpeedMps: l.launch.ballSpeedMps,
        lowPointCm: d?.found ? d.lowPointCm! : null, pathDeg: d?.found ? d.pathDeg! : null, faceDeg: d?.found ? d.faceDeg! : null,
        strike: l.strike, speedSource: s.model.speedSource,
      })
        .then(() => setSaved((n) => n + 1))
        .catch((e) => console.warn('history', e));
    }, 0);
  }

  async function start(asDemo = false) {
    setStatus('starting');
    unlockAudio();
    demoRef.current = asDemo;
    setDemo(asDemo);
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
        const cam = await openCamera(videoRef.current!, { camera: s0.camera, width: profile.width, height: profile.height, fps: profile.requestFps, os: caps.os });
        streamRef.current = cam.stream;
        info = cam.info;
      }
      // the facing actually delivered decides the mirroring (a laptop webcam reports none: mirror)
      setMirror(info.facing !== 'environment');
      setCameraNote(info.note);
      setVideoSize({ w: info.width, h: info.height });
      const eng = new Engine({ video: videoRef.current!, overlay: overlayRef.current!, probe: probeRef.current!, badge: badgeRef.current! }, { caps, profile });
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
        { replaySeconds: profile.replaySeconds, cameraFps: info.settingsFps },
      );
      sessionRef.current = session;
      eng.onFrame(() => mat.draw(eng.overlayCtx));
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

  return (
    <div className="fixed inset-0 bg-black text-white select-none overflow-hidden">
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

      {/* top bar: state badge, mat, clubs */}
      <div className="absolute top-3 left-3 right-56 portrait:right-3 flex items-center gap-2 flex-wrap">
        <div ref={badgeRef} data-testid="badge" className="px-3 py-1 rounded-full bg-white/15 backdrop-blur text-sm font-semibold tracking-wide">
          READY
        </div>
        {status === 'live' && (
          <>
            <button data-testid="mat-button" className="px-3 py-1 rounded-full bg-white/15 text-sm" onClick={() => setEditMat(!editMat)}>
              Mat {matStatus?.source === 'manual' ? '(manual)' : matStatus?.fit ? '✓' : '?'}
            </button>
            <button data-testid="reset-mat" className="px-3 py-1 rounded-full bg-amber-400 text-black text-sm font-semibold" onClick={resetMat}>
              Reset mat
            </button>
            <button data-testid="mat-debug-button" className={`px-3 py-1 rounded-full text-sm ${matDebugOpen ? 'bg-sky-500 text-black' : 'bg-white/15'}`} onClick={() => { setMatDebugOpen(!matDebugOpen); setLearning(false); }}>
              Mat debug
            </button>
          </>
        )}
        {hasInstallPrompt() && (
          <button data-testid="install-button" className="px-3 py-1 rounded-full bg-emerald-500 text-black text-sm font-semibold" onClick={() => void promptInstall()}>Install</button>
        )}
        <button data-testid="pipeline-button" className="px-3 py-1 rounded-full bg-violet-500 text-white text-sm font-semibold" onClick={openPipeline}>Pipeline</button>
        <button data-testid="history-button" className="px-3 py-1 rounded-full bg-white/15 text-sm" onClick={() => setSide(side === 'history' ? null : 'history')}>History</button>
        <button data-testid="settings-button" className="px-3 py-1 rounded-full bg-white/15 text-sm" onClick={() => setSide(side === 'settings' ? null : 'settings')}>Settings</button>
        <button data-testid="gspro-button" className="px-3 py-1 rounded-full bg-white/15 text-sm" onClick={() => setSide(side === 'gspro' ? null : 'gspro')}>
          GSPro{relayStatus.state === 'connected' ? (relayStatus.gspro ? ' ✓' : ' …') : ''}
        </button>
        <div data-testid="clubs" className="flex gap-1">
          {CLUBS.map((c) => (
            <button
              key={c.id}
              className={`px-2 py-1 rounded-full text-xs font-semibold ${settings.club === c.id ? 'bg-emerald-500 text-black' : 'bg-white/15'}`}
              onClick={() => setSettings({ club: c.id })}
            >
              {c.id}
            </button>
          ))}
        </div>
      </div>
      {demo && status === 'live' && (
        <div data-testid="demo-banner" className="absolute bottom-24 left-3 max-w-xs px-3 py-1 rounded-lg bg-fuchsia-600/90 text-xs">
          Demo: a rendered, synthetic golfer and mat run through the full pipeline (pose, swing timing, mat, divot, flight). Not a real
          swing; these shots are not saved.{' '}
          <button className="underline" onClick={() => location.reload()}>Use my camera</button>
        </div>
      )}
      {cameraNote && status === 'live' && (
        <div data-testid="camera-note" className="absolute top-14 right-3 max-w-xs px-3 py-1 rounded-lg bg-amber-500/90 text-black text-xs">{cameraNote}</div>
      )}
      {big && <BigResults shot={big} units={units} onClose={() => setBig(null)} />}
      {(matStatus?.warning || matStatus?.notice) && !matDebugOpen && (
        <div className="absolute top-14 portrait:top-[13rem] left-3 max-w-sm space-y-1">
          {matStatus.warning && (
            <div data-testid="mat-warning" className="flex items-center gap-2 px-3 py-1 rounded-lg bg-amber-500/90 text-black text-xs">
              <span className="flex-1">{matStatus.warning}</span>
              {(matStatus.offerReset || !matStatus.fit) && (
                <button data-testid="mat-warning-reset" className="px-2 py-0.5 rounded bg-black/80 text-white font-semibold" onClick={resetMat}>Reset mat</button>
              )}
            </div>
          )}
          {matStatus.notice && (
            <div data-testid="mat-notice" className={`px-3 py-1 rounded-lg text-xs ${matStatus.fit ? 'bg-emerald-600/90' : 'bg-red-600/90'}`}>{matStatus.notice}</div>
          )}
        </div>
      )}
      {matDebugOpen && (
        <div className="absolute left-3 top-14 portrait:top-[13rem] w-[min(46vw,460px)] portrait:w-auto portrait:right-3">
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
        <div data-testid="diag-status" className="fixed z-40 bottom-16 left-1/2 -translate-x-1/2 flex items-center gap-2 px-3 py-2 rounded-xl bg-neutral-900/95 text-xs">
          <span>{diag.msg}</span>
          {diag.file && <button className="px-2 py-0.5 rounded bg-emerald-500 text-black font-semibold" onClick={() => deliver(diag.file!)}>Share file</button>}
          <button className="px-2 py-0.5 rounded bg-white/10" onClick={() => setDiag(null)}>✕</button>
        </div>
      )}
      {editMat && (
        <div className="absolute left-1/2 -translate-x-1/2 top-14 flex gap-2">
          <button className="px-4 py-2 rounded-xl bg-emerald-500 text-black font-semibold" onClick={() => setEditMat(false)}>Done</button>
          <button className="px-4 py-2 rounded-xl bg-white/15" onClick={resetMat}>Reset to auto</button>
        </div>
      )}

      <div
        ref={probeRef}
        data-testid="probe"
        className="absolute top-3 right-3 max-w-[23rem] portrait:max-w-none portrait:top-24 portrait:left-3 px-2 py-1 rounded bg-black/60 font-mono text-[11px] leading-snug whitespace-pre-line"
        onClick={() => engineRef.current?.resume()}
      >
        {versionLabel()}
        {'\n'}camera off · fps —
      </div>
      {updateStatus.startsWith('new version') && (
        <div data-testid="update-banner" className="absolute top-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 px-3 py-1.5 rounded-full bg-sky-500 text-black text-sm font-semibold">
          {updateStatus === 'new version, reloading' ? 'New version, reloading…' : 'New version'}
          {updateStatus === 'new version, reload' && <button className="px-2 rounded-full bg-black/80 text-white" onClick={() => location.reload()}>Reload</button>}
        </div>
      )}
      {status === 'live' && videoSize.h > videoSize.w && (
        <div data-testid="portrait-note" className="absolute left-3 right-3 portrait:top-[9.5rem] top-24 mx-auto max-w-md px-3 py-1 rounded-lg bg-sky-600/90 text-xs">
          Portrait camera ({videoSize.w}×{videoSize.h}). This works, but the intended setup is the iPad in landscape, face-on, 2 to 2.5 m away.
        </div>
      )}

      {shot && (
        <div data-testid="metrics" className="absolute bottom-3 left-3 portrait:right-3 flex flex-wrap gap-4 px-3 py-2 rounded-xl bg-black/70 text-sm">
          <Metric label="Carry" value={dist(shot.model.flight.carryM, units)} est />
          <Metric label="Offline" value={offline(shot.model.flight.offlineM, units)} est />
          <Metric label="Low point" value={shot.divot?.found ? `${signed(shot.divot.lowPointCm!)} cm` : '—'} est />
          <Metric label="Tempo" value={`${shot.tempo.toFixed(1)}:1`} />
          <button className="px-2 rounded bg-white/10" onClick={() => { setShowShot(true); setSide('shot'); }}>Shot</button>
        </div>
      )}

      {side === 'shot' && shot && showShot && (
        <div className="absolute right-3 top-12 w-[min(46vw,560px)] portrait:w-auto portrait:left-3 max-h-[calc(100%-4rem)] overflow-y-auto">
          <ShotPanel shot={shot} previous={history} units={units} onClose={() => setShowShot(false)} onCalibrate={calibrate} />
        </div>
      )}
      {side === 'history' && (
        <div className="absolute right-3 top-12 w-[min(40vw,420px)] portrait:w-auto portrait:left-3 max-h-[calc(100%-4rem)] overflow-y-auto">
          <HistoryView units={units} refresh={saved} onClose={() => setSide(null)} />
        </div>
      )}
      {side === 'gspro' && (
        <div className="absolute right-3 top-12 w-[min(44vw,460px)] portrait:w-auto portrait:left-3 max-h-[calc(100%-4rem)] overflow-y-auto">
          <GsproView bridge={bridge} status={relayStatus} viaRelay={viaRelay} onChange={setBridge} onClose={() => setSide(null)} />
        </div>
      )}
      {side === 'settings' && (
        <div className="absolute right-3 top-12 w-[min(40vw,420px)] portrait:w-auto portrait:left-3 max-h-[calc(100%-4rem)] overflow-y-auto">
          <SettingsView
            s={settings}
            set={setSettings}
            onClose={() => setSide(null)}
            onMatDebug={status === 'live' ? () => { setSide(null); setMatDebugOpen(true); } : undefined}
            onSaveDiagnostics={() => void saveDiagnostics()}
            updateStatus={updateStatus}
            onSaveSession={() => {
              const l = lastSessionRef.current;
              if (l) download(sessionFileBlob(l.data, l.summary, 'app'));
            }}
          />
        </div>
      )}

      {status !== 'live' && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="max-w-md mx-4 p-6 rounded-2xl bg-neutral-900/90 space-y-4">
            <h1 className="text-2xl font-bold">swingcam</h1>
            <p className="text-sm text-neutral-300">
              Ball-free golf practice, all on this iPad. Stand face-on to the front camera, 2 to 2.5 m away, iPad at hip height and
              tilted down so it sees your head and the whole mat. Turn off Center Stage (Control Centre, Video Effects) and use bright light
              for 60 fps. Landscape on the iPad is the intended setup; a phone or portrait camera works for trying it out.
            </p>
            <div className="flex gap-2" role="group" aria-label="Camera">
              {([['front', 'Front camera'], ['rear', 'Rear camera (best accuracy)']] as const).map(([k, label]) => (
                <button
                  key={k}
                  data-testid={`camera-${k}`}
                  aria-pressed={settings.camera === k}
                  className={`flex-1 py-2 rounded-xl text-sm ${settings.camera === k ? 'bg-white text-black font-semibold' : 'bg-white/10'}`}
                  onClick={() => { setSettings({ camera: k }); setMirror(k !== 'rear'); }}
                >
                  {label}
                </button>
              ))}
            </div>
            {settings.camera === 'rear' && (
              <p className="text-xs text-neutral-400">Rear camera: higher resolution and the better lens. You will not see the screen, so results are spoken and shown large after each swing.</p>
            )}
            {hasCamera() ? (
              <button className="w-full py-3 rounded-xl bg-emerald-500 text-black font-bold disabled:opacity-50" disabled={status === 'starting'} onClick={() => start(false)}>
                {status === 'starting' && !demo ? 'Starting…' : 'Start camera'}
              </button>
            ) : (
              <p data-testid="no-camera" className="text-amber-300 text-sm">This browser has no camera access here. Watch the demo to see what swingcam does.</p>
            )}
            {demoSupported() && (
              <button
                data-testid="demo-button"
                className={`w-full py-3 rounded-xl font-bold disabled:opacity-50 ${hasCamera() ? 'bg-white/10' : 'bg-emerald-500 text-black'}`}
                disabled={status === 'starting'}
                onClick={() => start(true)}
              >
                {status === 'starting' && demo ? 'Loading the demo…' : 'Watch the demo (no camera needed)'}
              </button>
            )}
            {status === 'error' && <p className="text-red-400 text-sm">{error}</p>}
            {(() => {
              const h = installHint(caps, { standalone: caps.features.standalone, prompt: hasInstallPrompt() });
              return h.kind === 'manual' ? <p data-testid="install-hint" className="text-xs text-neutral-400">{h.text}</p> : null;
            })()}
            <button data-testid="start-pipeline" className="w-full py-2 rounded-xl bg-white/10 text-sm" onClick={openPipeline}>
              Pipeline view (replay a diagnostics file)
            </button>
            <p data-testid="start-version" className="text-[11px] text-neutral-500 font-mono">{versionLabel()}{updateStatus ? ` · ${updateStatus}` : ''}</p>
          </div>
        </div>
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
        />
      )}
    </div>
  );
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

function Metric({ label, value, est }: { label: string; value: string; est?: boolean }) {
  return (
    <div className="flex flex-col">
      <span className="text-[10px] uppercase tracking-wider text-neutral-400">
        {label}
        {est && <span title="estimate"> ~</span>}
      </span>
      <span className="font-semibold tabular-nums">{value}</span>
    </div>
  );
}
