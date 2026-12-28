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
  const [side, setSide] = useState<'shot' | 'history' | 'settings' | null>(null);
  const [saved, setSaved] = useState(0);

  function setSettings(patch: Partial<Settings>) {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettingsState(next);
    saveSettings(next);
    matRef.current.configure(next.matWidthCm, next.matDepthCm, next.ballLineCm, next.manualCorners, next.matMode, next.customMat);
    if (patch.handedness) sessionRef.current?.setHandedness(next.handedness);
  }

  function onShot(c: ShotCapture) {
    // one-shot pipeline, off the frame callback
    setTimeout(() => {
      const s = processShot(++shotsRef.current, c, matRef.current, settingsRef.current);
      // keep the shot as a session file the user can save (regression tests from real swings)
      try {
        const st = settingsRef.current, ses = sessionRef.current, m = matRef.current;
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

  async function start() {
    setStatus('starting');
    unlockAudio();
    try {
      const params = new URLSearchParams(location.search);
      const clip = params.get('clip');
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
      engineRef.current = eng;
      const mat = matRef.current;
      const s = settingsRef.current;
      mat.configure(s.matWidthCm, s.matDepthCm, s.ballLineCm, s.manualCorners, s.matMode, s.customMat);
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
        if (mat.cv && mat.enabled && !mat.status.fit && f.tS - lastTry > 2) {
          lastTry = f.tS;
          mat.refit(session.still(f.video, f.tS).image, true);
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
    const k = solveCalibration(shot.model.club, shot.model.rawSpeedMps, shot.divot, shot.handedness, carryM);
    setSettings({ calibration: { ...s.calibration, [shot.model.club.id]: k } });
  }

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
          <button data-testid="mat-button" className="px-3 py-1 rounded-full bg-white/15 text-sm" onClick={() => setEditMat(!editMat)}>
            Mat {matStatus?.source === 'manual' ? '(manual)' : matStatus?.fit ? '✓' : '?'}
          </button>
        )}
        <button data-testid="history-button" className="px-3 py-1 rounded-full bg-white/15 text-sm" onClick={() => setSide(side === 'history' ? null : 'history')}>History</button>
        <button data-testid="settings-button" className="px-3 py-1 rounded-full bg-white/15 text-sm" onClick={() => setSide(side === 'settings' ? null : 'settings')}>Settings</button>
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
      {side === 'settings' && (
        <div className="absolute right-3 top-12 w-[min(40vw,420px)] portrait:w-auto portrait:left-3 max-h-[calc(100%-4rem)] overflow-y-auto">
          <SettingsView s={settings} set={setSettings} onClose={() => setSide(null)}
            onSaveSession={() => {
              const l = lastSessionRef.current;
              if (l) download(sessionFileBlob(l.data, l.summary, 'app'));
            }} />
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
            <button className="w-full py-3 rounded-xl bg-emerald-500 text-black font-bold disabled:opacity-50" disabled={status === 'starting'} onClick={start}>
              {status === 'starting' ? 'Starting…' : 'Start camera'}
            </button>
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
