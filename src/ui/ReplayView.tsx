// Slow-motion replay of the buffered frames with the skeleton. Scrub with the slider or
// loop at 1/4 speed. Drawing runs in its own rAF loop through refs (no per-frame re-render).
import { useEffect, useRef, useState } from 'react';
import type { Replay } from '../engine/session.ts';
import { BONES } from '../engine/skeleton.ts';

export function ReplayView({ replay, onClose }: { replay: Replay; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sliderRef = useRef<HTMLInputElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState(true);
  const playingRef = useRef(true);
  const posRef = useRef(0);
  playingRef.current = playing;

  useEffect(() => {
    const items = replay.ring.items().filter((x) => x.t >= replay.timing.takeawayT - 0.3);
    if (!items.length) return;
    const t0 = items[0].t, t1 = items[items.length - 1].t;
    const { impactT, topT, takeawayT } = replay.timing;
    let raf = 0;
    let last = performance.now();
    const draw = () => {
      const now = performance.now();
      if (playingRef.current) {
        posRef.current += ((now - last) / 1000) * 0.25;
        if (posRef.current > t1 - t0) posRef.current = 0;
        if (sliderRef.current) sliderRef.current.value = String(posRef.current / (t1 - t0 || 1));
      }
      last = now;
      const t = t0 + posRef.current;
      let it = items[0];
      for (const x of items) if (x.t <= t) it = x;
      const c = canvasRef.current;
      if (c) {
        c.width = replay.width;
        c.height = replay.height;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(it.slot.canvas, 0, 0);
        if (it.slot.has) {
          const L = it.slot.lms, w = c.width, h = c.height;
          ctx.strokeStyle = '#7CFFB2';
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (const [a, b] of BONES) {
            if (L[a * 3 + 2] < 0.3 || L[b * 3 + 2] < 0.3) continue;
            ctx.moveTo(L[a * 3] * w, L[a * 3 + 1] * h);
            ctx.lineTo(L[b * 3] * w, L[b * 3 + 1] * h);
          }
          ctx.stroke();
        }
      }
      if (labelRef.current) {
        const tag = Math.abs(t - impactT) < 0.03 ? ' · IMPACT' : Math.abs(t - topT) < 0.03 ? ' · TOP' : Math.abs(t - takeawayT) < 0.03 ? ' · TAKEAWAY' : '';
        labelRef.current.textContent = `${((t - impactT) * 1000).toFixed(0)} ms${tag}`;
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    const onInput = () => {
      posRef.current = Number(sliderRef.current!.value) * (t1 - t0);
    };
    const s = sliderRef.current!;
    s.addEventListener('input', onInput);
    return () => {
      cancelAnimationFrame(raf);
      s.removeEventListener('input', onInput);
    };
  }, [replay]);

  return (
    <div data-testid="replay" className="flex flex-col gap-2 p-3 rounded-2xl bg-sunk/60 border border-line">
      <div className="flex items-center justify-between text-sm">
        <span className="font-semibold">Slow-mo replay</span>
        <span ref={labelRef} className="font-mono text-xs text-ink-2" />
        <button className="px-2 py-0.5 rounded bg-white/10" onClick={onClose}>✕</button>
      </div>
      <canvas ref={canvasRef} className="w-full rounded-lg bg-black" style={{ transform: 'scaleX(-1)' }} />
      <div className="flex items-center gap-2">
        <button className="px-3 py-1 rounded bg-white/10 text-sm" onClick={() => setPlaying(!playing)}>
          {playing ? 'Pause' : 'Play ¼×'}
        </button>
        <input ref={sliderRef} type="range" min={0} max={1} step={0.001} defaultValue={0} className="flex-1" onPointerDown={() => setPlaying(false)} />
      </div>
    </div>
  );
}
