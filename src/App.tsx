import { useEffect, useRef, useState } from 'react';
import { openCamera, stopCamera } from './camera/camera.ts';
import { Engine } from './engine/engine.ts';

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [status, setStatus] = useState<'off' | 'starting' | 'live' | 'error'>('off');
  const [error, setError] = useState('');

  async function start() {
    setStatus('starting');
    try {
      const { stream, info } = await openCamera(videoRef.current!, 60);
      streamRef.current = stream;
      const eng = new Engine({ video: videoRef.current!, overlay: overlayRef.current!, probe: probeRef.current!, badge: badgeRef.current! });
      eng.settingsFps = info.settingsFps;
      engineRef.current = eng;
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
