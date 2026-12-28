// Mat debug: live picture of the auto fit (mask, candidates, chosen quadrilateral) over the
// preview, a panel with every candidate and why it was rejected, and the tools to fix it:
// learn the mat colour from a tap, drag the corners, reset the mat, save diagnostics.
import { useEffect, useRef } from 'react';
import type { Pt } from '../core/homography.ts';
import type { FitDebug } from '../vision/matFit.ts';
import { drawMatDebug } from './matDebugDraw.ts';

/** Inside the mirrored preview: draws in video pixel coordinates; taps map back to them. */
export function MatDebugOverlay({ debug, w, h, learning, onTap }: { debug: FitDebug | null; w: number; h: number; learning: boolean; onTap: (p: Pt) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !debug) return;
    if (c.width !== debug.width || c.height !== debug.height) {
      c.width = debug.width;
      c.height = debug.height;
    }
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, c.width, c.height);
    drawMatDebug(ctx, debug, { mirrorText: true });
  }, [debug]);
  return (
    <>
      <canvas ref={ref} data-testid="mat-debug-canvas" className="absolute inset-0 w-full h-full object-contain pointer-events-none" />
      {learning && (
        <svg
          ref={svgRef}
          data-testid="mat-learn-target"
          viewBox={`0 0 ${w} ${h}`}
          preserveAspectRatio="xMidYMid meet"
          className="absolute inset-0 w-full h-full cursor-crosshair touch-none"
          onPointerDown={(e) => {
            const m = svgRef.current?.getScreenCTM();
            if (!m) return;
            const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
            if (p.x >= 0 && p.y >= 0 && p.x <= w && p.y <= h) onTap({ x: p.x, y: p.y });
          }}
        >
          <rect x={0} y={0} width={w} height={h} fill="rgba(56,189,248,0.08)" />
        </svg>
      )}
    </>
  );
}

const dot = { chosen: 'bg-green-500', rejected: 'bg-red-500', 'not used': 'bg-neutral-400' } as const;

export function MatDebugPanel(props: {
  debug: FitDebug | null;
  learning: boolean;
  cvReady: boolean;
  onLearn: () => void;
  onCorners: () => void;
  onReset: () => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const d = props.debug;
  return (
    <div data-testid="mat-debug" className="p-3 bg-neutral-900/95 rounded-2xl space-y-2 text-sm">
      <div className="flex items-center gap-2">
        <span className="font-semibold">Mat debug</span>
        {d && (
          <span data-testid="mat-debug-result" className={`px-2 py-0.5 rounded-full text-xs font-semibold ${d.fit ? 'bg-green-500 text-black' : 'bg-red-500'}`}>
            {d.fit ? 'mat found' : 'no mat'}
          </span>
        )}
        <div className="flex-1" />
        <button className="px-2 py-0.5 rounded bg-white/10" onClick={props.onClose}>✕</button>
      </div>
      {!props.cvReady && <p className="text-xs text-neutral-400">Loading OpenCV…</p>}
      {d && (
        <>
          <p className="text-xs text-neutral-300">
            Mask {d.maskPct.toFixed(1)}% of the frame · hue {d.color.hueMin}–{d.color.hueMax}°, sat ≥ {d.color.satMin}, value ≥ {d.color.valMin}, area ≥ {d.color.minAreaPct}%
          </p>
          {!d.fit && <p data-testid="mat-debug-reason" className="text-xs text-red-300">{d.reason}</p>}
          <ol data-testid="mat-candidates" className="space-y-1 text-xs max-h-40 overflow-y-auto">
            {d.candidates.length === 0 && <li className="text-neutral-400">no blobs</li>}
            {d.candidates.map((c, i) => (
              <li key={i} className="flex gap-2 items-start">
                <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${dot[c.status]}`} />
                <span>
                  <b>#{i + 1}</b> {c.areaPct.toFixed(1)}% · fill {(100 * c.fill).toFixed(0)}% · {c.status}: {c.reason}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
      {props.learning && <p className="text-xs text-sky-300">Tap the mat in the picture (a plain area, not a white line).</p>}
      <div className="flex flex-wrap gap-2">
        <button data-testid="mat-learn" className={`px-3 py-1 rounded-lg text-xs ${props.learning ? 'bg-sky-500 text-black' : 'bg-white/15'}`} onClick={props.onLearn}>
          {props.learning ? 'Cancel tap' : 'Learn colour (tap the mat)'}
        </button>
        <button className="px-3 py-1 rounded-lg bg-white/15 text-xs" onClick={props.onCorners}>Drag corners</button>
        <button className="px-3 py-1 rounded-lg bg-white/15 text-xs" onClick={props.onReset}>Reset mat</button>
        <button className="px-3 py-1 rounded-lg bg-white/15 text-xs" onClick={props.onSave}>Save diagnostics</button>
      </div>
    </div>
  );
}
