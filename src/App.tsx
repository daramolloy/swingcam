import { useEffect, useRef, useState } from 'react';
import { openCamera, stopCamera } from './camera/camera.ts';
import { cmPerTorso } from './core/scale.ts';
import type { Pt } from './core/homography.ts';
import { Engine } from './engine/engine.ts';
import { MatController, type MatStatus } from './engine/matController.ts';
import { SwingSession, type ShotCapture } from './engine/session.ts';
import { loadSettings, saveSettings, type Settings } from './store/settings.ts';
import type { DivotResult } from './vision/divot.ts';
import { DivotView } from './ui/DivotView.tsx';
import { MatEditor } from './ui/MatEditor.tsx';
import { ReplayView } from './ui/ReplayView.tsx';

export type Shot = {
  n: number;
  capture: ShotCapture;
  tempo: number;
  backswingS: number;
  downswingS: number;
  swayHeadCm: number;
  swayHipCm: number;
  divot: DivotResult | null;
  ballLineCm: number;
};

type ShotDebug = Omit<Shot, 'capture' | 'divot'> & { divot: Omit<DivotResult, 'topdown'> | null };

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
  const [showReplay, setShowReplay] = useState(false);
  const [matStatus, setMatStatus] = useState<MatStatus | null>(null);
  const [editMat, setEditMat] = useState(false);
  const [videoSize, setVideoSize] = useState({ w: 0, h: 0 });

  function setSettings(patch: Partial<Settings>) {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettingsState(next);
    saveSettings(next);
    matRef.current.configure(next.matWidthCm, next.matDepthCm, next.ballLineCm, next.manualCorners);
    sessionRef.current?.setHandedness(next.handedness);
  }

  function onShot(c: ShotCapture) {
    const s = settingsRef.current;
    const k = cmPerTorso(s.heightCm);
    // one-shot pipeline, off the frame callback
    setTimeout(() => {
      let divot: DivotResult | null = null;
      try {
        if (c.before && c.after) divot = matRef.current.divot(c.before.image, c.after.image, s.handedness);
      } catch (e) {
        console.warn('divot analysis failed', e);
      }
      const result: Shot = {
        n: ++shotsRef.current,
        capture: c,
        tempo: c.timing.tempo,
        backswingS: c.timing.backswingS,
        downswingS: c.timing.downswingS,
        swayHeadCm: c.timing.swayHead * k,
        swayHipCm: c.timing.swayHip * k,
        divot,
        ballLineCm: s.ballLineCm,
      };
      const dbg = engineRef.current!.debug as unknown as { shots: ShotDebug[] };
      const { capture: _c, divot: d, ...rest } = result;
      void _c;
      (dbg.shots ??= []).push({ ...rest, divot: d ? { ...d, topdown: undefined } as Omit<DivotResult, 'topdown'> : null });
      setShot(result);
      setShowReplay(true);
    }, 0);
  }

  async function start() {
    setStatus('starting');
    try {
      const { stream, info } = await openCamera(videoRef.current!, 60);
      streamRef.current = stream;
      setVideoSize({ w: info.width, h: info.height });
      const eng = new Engine({ video: videoRef.current!, overlay: overlayRef.current!, probe: probeRef.current!, badge: badgeRef.current! });
      eng.settingsFps = info.settingsFps;
      engineRef.current = eng;
      const mat = matRef.current;
      const s = settingsRef.current;
      mat.configure(s.matWidthCm, s.matDepthCm, s.ballLineCm, s.manualCorners);
      mat.onChange = (st) => {
        setMatStatus({ ...st });
        (eng.debug as unknown as { mat: unknown }).mat = st.fit ? { corners: st.fit.corners, source: st.source, warning: st.warning, pxPerCm: st.fit.pxPerCm, fitMs: st.fitMs } : null;
      };
      const session = new SwingSession(eng, { onShot, onAddress: (still) => mat.refit(still.image) }, s.handedness);
      sessionRef.current = session;
      eng.onFrame(() => mat.draw(eng.overlayCtx));
      // keep looking for the mat while idle until it is found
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

  useEffect(() => () => {
    engineRef.current?.stop();
    stopCamera(streamRef.current);
  }, []);

  const corners: Pt[] | null = matStatus?.fit?.corners ?? (videoSize.w ? defaultCorners(videoSize.w, videoSize.h) : null);

  return (
    <div className="fixed inset-0 bg-black text-white select-none overflow-hidden">
      {/* mirrored preview: video and overlay flip together; processing uses the unmirrored frame */}
      <div data-testid="preview" className="absolute inset-0" style={{ transform: 'scaleX(-1)' }}>
        <video ref={videoRef} className="absolute inset-0 w-full h-full object-contain" playsInline muted />
        <canvas ref={overlayRef} className="absolute inset-0 w-full h-full object-contain pointer-events-none" />
        {editMat && corners && (
          <MatEditor
            w={videoSize.w}
            h={videoSize.h}
            corners={corners}
            onChange={(c) => setSettings({ manualCorners: { w: videoSize.w, h: videoSize.h, corners: c } })}
          />
        )}
      </div>

      <div className="absolute top-3 left-3 flex items-center gap-2">
        <div ref={badgeRef} data-testid="badge" className="px-3 py-1 rounded-full bg-white/15 backdrop-blur text-sm font-semibold tracking-wide">
          READY
        </div>
        {status === 'live' && (
          <button data-testid="mat-button" className="px-3 py-1 rounded-full bg-white/15 text-sm" onClick={() => setEditMat(!editMat)}>
            Mat {matStatus?.source === 'manual' ? '(manual)' : matStatus?.fit ? '✓' : '?'}
          </button>
        )}
      </div>
      {matStatus?.warning && (
        <div data-testid="mat-warning" className="absolute top-12 left-3 max-w-sm px-3 py-1 rounded-lg bg-amber-500/90 text-black text-xs">
          {matStatus.warning}
        </div>
      )}
      {editMat && (
        <div className="absolute left-1/2 -translate-x-1/2 top-3 flex gap-2">
          <button className="px-4 py-2 rounded-xl bg-emerald-500 text-black font-semibold" onClick={() => setEditMat(false)}>Done</button>
          <button className="px-4 py-2 rounded-xl bg-white/15" onClick={() => { setSettings({ manualCorners: null }); setEditMat(false); }}>Reset to auto</button>
        </div>
      )}

      <div ref={probeRef} data-testid="probe" className="absolute top-3 right-3 px-2 py-1 rounded bg-black/60 font-mono text-xs">
        camera off · fps —
      </div>

      {shot && (
        <div data-testid="metrics" className="absolute bottom-3 left-3 flex gap-3 px-3 py-2 rounded-xl bg-black/70 text-sm">
          <Metric label="Tempo" value={`${shot.tempo.toFixed(1)}:1`} />
          <Metric label="Low point" value={shot.divot?.found ? `${fmtSigned(shot.divot.lowPointCm!)} cm` : '—'} est />
          <Metric label="Path" value={shot.divot?.found ? `${fmtSigned(shot.divot.pathDeg!)}°` : '—'} est />
          <Metric label="Face" value={shot.divot?.found ? `${fmtSigned(shot.divot.faceDeg!)}°` : '—'} est />
          <Metric label="Head sway" value={`${shot.swayHeadCm.toFixed(0)} cm`} est />
          <button className="px-2 rounded bg-white/10" onClick={() => setShowReplay(true)}>Shot</button>
        </div>
      )}

      {shot && showReplay && (
        <div className="absolute right-3 bottom-3 w-[min(46vw,560px)] space-y-2">
          {shot.divot && <DivotView divot={shot.divot} ballLineCm={shot.ballLineCm} />}
          <ReplayView replay={shot.capture.replay} onClose={() => setShowReplay(false)} />
        </div>
      )}

      {status !== 'live' && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="max-w-md mx-4 p-6 rounded-2xl bg-neutral-900/90 space-y-4">
            <h1 className="text-2xl font-bold">swingcam</h1>
            <p className="text-sm text-neutral-300">
              Ball-free golf practice, all on this iPad. Stand face-on to the front camera, 2 to 2.5 m away, iPad at hip height and
              tilted down so it sees your head and the whole mat. Turn off Center Stage (Control Centre, Video Effects) and use bright light
              for 60 fps.
            </p>
            <button
              className="w-full py-3 rounded-xl bg-emerald-500 text-black font-bold disabled:opacity-50"
              disabled={status === 'starting'}
              onClick={start}
            >
              {status === 'starting' ? 'Starting…' : 'Start camera'}
            </button>
            {status === 'error' && <p className="text-red-400 text-sm">{error}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

const fmtSigned = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;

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
