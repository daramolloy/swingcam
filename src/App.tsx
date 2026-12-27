import { useEffect, useRef, useState } from 'react';
import { openCamera, stopCamera } from './camera/camera.ts';
import { cmPerTorso } from './core/scale.ts';
import { Engine } from './engine/engine.ts';
import { SwingSession, type ShotCapture } from './engine/session.ts';
import { ReplayView } from './ui/ReplayView.tsx';

type ShotSummary = { n: number; tempo: number; backswingS: number; downswingS: number; swayHeadCm: number; swayHipCm: number };

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const sessionRef = useRef<SwingSession | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const shotsRef = useRef(0);
  const [status, setStatus] = useState<'off' | 'starting' | 'live' | 'error'>('off');
  const [error, setError] = useState('');
  const [capture, setCapture] = useState<ShotCapture | null>(null);
  const [summary, setSummary] = useState<ShotSummary | null>(null);
  const [showReplay, setShowReplay] = useState(false);
  const heightCm = 175;

  function onShot(c: ShotCapture) {
    const k = cmPerTorso(heightCm);
    const s: ShotSummary = {
      n: ++shotsRef.current,
      tempo: c.timing.tempo,
      backswingS: c.timing.backswingS,
      downswingS: c.timing.downswingS,
      swayHeadCm: c.timing.swayHead * k,
      swayHipCm: c.timing.swayHip * k,
    };
    const dbg = engineRef.current!.debug as unknown as { shots: ShotSummary[] };
    (dbg.shots ??= []).push(s);
    setCapture(c);
    setSummary(s);
    setShowReplay(true);
  }

  async function start() {
    setStatus('starting');
    try {
      const { stream, info } = await openCamera(videoRef.current!, 60);
      streamRef.current = stream;
      const eng = new Engine({ video: videoRef.current!, overlay: overlayRef.current!, probe: probeRef.current!, badge: badgeRef.current! });
      eng.settingsFps = info.settingsFps;
      engineRef.current = eng;
      sessionRef.current = new SwingSession(eng, { onShot });
      await eng.start();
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

  return (
    <div className="fixed inset-0 bg-black text-white select-none overflow-hidden">
      {/* mirrored preview: video and overlay flip together; processing uses the unmirrored frame */}
      <div data-testid="preview" className="absolute inset-0" style={{ transform: 'scaleX(-1)' }}>
        <video ref={videoRef} className="absolute inset-0 w-full h-full object-contain" playsInline muted />
        <canvas ref={overlayRef} className="absolute inset-0 w-full h-full object-contain pointer-events-none" />
      </div>

      <div className="absolute top-3 left-3 flex items-center gap-2">
        <div ref={badgeRef} data-testid="badge" className="px-3 py-1 rounded-full bg-white/15 backdrop-blur text-sm font-semibold tracking-wide">
          READY
        </div>
      </div>

      <div ref={probeRef} data-testid="probe" className="absolute top-3 right-3 px-2 py-1 rounded bg-black/60 font-mono text-xs">
        camera off · fps —
      </div>

      {summary && (
        <div data-testid="metrics" className="absolute bottom-3 left-3 flex gap-3 px-3 py-2 rounded-xl bg-black/70 text-sm">
          <Metric label="Tempo" value={`${summary.tempo.toFixed(1)}:1`} />
          <Metric label="Back / down" value={`${summary.backswingS.toFixed(2)} / ${summary.downswingS.toFixed(2)} s`} />
          <Metric label="Head sway" value={`${summary.swayHeadCm.toFixed(0)} cm`} est />
          <Metric label="Hip sway" value={`${summary.swayHipCm.toFixed(0)} cm`} est />
          <button className="px-2 rounded bg-white/10" onClick={() => setShowReplay(true)}>Replay</button>
        </div>
      )}

      {capture && showReplay && (
        <div className="absolute right-3 bottom-3 w-[min(46vw,560px)]">
          <ReplayView replay={capture.replay} onClose={() => setShowReplay(false)} />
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
