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

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const sessionRef = useRef<SwingSession | null>(null);
  const matRef = useRef<MatController>(new MatController());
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

  function setSettings(patch: Partial<Settings>) {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettingsState(next);
    saveSettings(next);
    const ps = pipelineSettings();
    matRef.current.configure(ps.matWidthCm, ps.matDepthCm, ps.ballLineCm, ps.manualCorners);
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
      const dbg = engineRef.current!.debug as unknown as { shots: unknown[] };
      (dbg.shots ??= []).push(debugShot(s));
      setShot((prev) => {
        if (prev) setHistory((h) => [...h, prev.model.flight].slice(-20));
        return s;
      });
      setShowShot(true);
      setSide('shot');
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
        info = { width: v.videoWidth, height: v.videoHeight, requestedFps: 0, settingsFps: Number(params.get('clipfps') ?? 30), label: 'clip' };
      } else {
        const cam = await openCamera(videoRef.current!, 60);
        streamRef.current = cam.stream;
        info = cam.info;
      }
      setVideoSize({ w: info.width, h: info.height });
      const eng = new Engine({ video: videoRef.current!, overlay: overlayRef.current!, probe: probeRef.current!, badge: badgeRef.current! });
      eng.settingsFps = info.settingsFps;
      if (clip) eng.stepFps = info.settingsFps;
      if (asDemo) {
        // loop the clip forever at its real speed
        eng.stepLoops = Infinity;
        eng.stepRealtime = true;
      }
      engineRef.current = eng;
      const mat = matRef.current;
      const s = pipelineSettings();
      mat.configure(s.matWidthCm, s.matDepthCm, s.ballLineCm, s.manualCorners);
      mat.onChange = (st) => {
        setMatStatus({ ...st });
        (eng.debug as unknown as { mat: unknown }).mat = st.fit ? { corners: st.fit.corners, source: st.source, warning: st.warning, pxPerCm: st.fit.pxPerCm, fitMs: st.fitMs } : null;
      };
      const session = new SwingSession(
        eng,
        {
          onShot,
          onAddress: (still) => {
            if (settingsRef.current.chime) chime();
            relayRef.current?.ready(true, true);
            mat.refit(still.image);
          },
        },
        s.handedness,
      );
      sessionRef.current = session;
      eng.onFrame(() => mat.draw(eng.overlayCtx));
      // keep looking for the mat while it is not found
      let lastTry = 0;
      eng.onFrame((f) => {
        if (mat.cv && !mat.status.fit && f.tS - lastTry > 2) {
          lastTry = f.tS;
          mat.refit(session.still(f.video, f.tS).image);
        }
      });
      await eng.start();
      // OpenCV.js (13 MB) loads in the background; the mat is fitted once it is ready
      mat.init().catch((e) => setError(String(e)));
      setStatus('live');
      document.body.dataset.ready = '1';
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
    const onVis = () => { if (document.visibilityState === 'visible') engineRef.current?.resume(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      engineRef.current?.stop();
      stopCamera(streamRef.current);
    };
  }, []);

  const corners: Pt[] | null = matStatus?.fit?.corners ?? (videoSize.w ? defaultCorners(videoSize.w, videoSize.h) : null);
  const units = settings.units;

  return (
    <div className="fixed inset-0 bg-black text-white select-none overflow-hidden">
      {/* mirrored preview: video and overlay flip together; processing uses the unmirrored frame */}
      <div data-testid="preview" className="absolute inset-0" style={{ transform: 'scaleX(-1)' }}>
        {/* rendered (not display:none) and muted + playsInline + autoPlay: iOS WebKit only delivers frames to a playing, rendered inline video */}
        <video ref={videoRef} className="absolute inset-0 w-full h-full object-contain" playsInline muted autoPlay />
        <canvas ref={overlayRef} className="absolute inset-0 w-full h-full object-contain pointer-events-none" />
        {editMat && corners && (
          <MatEditor w={videoSize.w} h={videoSize.h} corners={corners} onChange={(c) => setSettings({ manualCorners: { w: videoSize.w, h: videoSize.h, corners: c } })} />
        )}
      </div>

      {/* top bar: state badge, mat, clubs */}
      <div className="absolute top-3 left-3 right-56 portrait:right-3 flex items-center gap-2 flex-wrap">
        <div ref={badgeRef} data-testid="badge" className="px-3 py-1 rounded-full bg-white/15 backdrop-blur text-sm font-semibold tracking-wide">
          READY
        </div>
        {status === 'live' && (
          <button data-testid="mat-button" className="px-3 py-1 rounded-full bg-white/15 text-sm" onClick={() => setEditMat(!editMat)}>
            Mat {matStatus?.source === 'manual' ? '(manual)' : matStatus?.fit ? '✓' : '?'}
          </button>
        )}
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
        <div data-testid="demo-banner" className="absolute bottom-20 left-1/2 -translate-x-1/2 max-w-md px-3 py-1 rounded-lg bg-fuchsia-600/90 text-xs text-center">
          Demo: a rendered, synthetic golfer and mat run through the full pipeline (pose, swing timing, mat, divot, flight). Not a real
          swing; these shots are not saved.{' '}
          <button className="underline" onClick={() => location.reload()}>Use my camera</button>
        </div>
      )}
      {matStatus?.warning && (
        <div data-testid="mat-warning" className="absolute top-14 left-3 max-w-sm px-3 py-1 rounded-lg bg-amber-500/90 text-black text-xs">
          {matStatus.warning}
        </div>
      )}
      {editMat && (
        <div className="absolute left-1/2 -translate-x-1/2 top-14 flex gap-2">
          <button className="px-4 py-2 rounded-xl bg-emerald-500 text-black font-semibold" onClick={() => setEditMat(false)}>Done</button>
          <button className="px-4 py-2 rounded-xl bg-white/15" onClick={() => { setSettings({ manualCorners: null }); setEditMat(false); }}>Reset to auto</button>
        </div>
      )}

      <div
        ref={probeRef}
        data-testid="probe"
        className="absolute top-3 right-3 max-w-52 portrait:max-w-none portrait:top-24 portrait:left-3 px-2 py-1 rounded bg-black/60 font-mono text-xs"
        onClick={() => engineRef.current?.resume()}
      >
        camera off · fps —
      </div>
      {status === 'live' && videoSize.h > videoSize.w && (
        <div data-testid="portrait-note" className="absolute left-3 right-3 portrait:top-40 top-24 mx-auto max-w-md px-3 py-1 rounded-lg bg-sky-600/90 text-xs">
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
          <SettingsView s={settings} set={setSettings} onClose={() => setSide(null)} />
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
          </div>
        </div>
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
