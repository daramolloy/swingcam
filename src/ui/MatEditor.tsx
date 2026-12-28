// Draggable mat corners (fallback for the auto fit). An SVG in video pixel coordinates inside
// the mirrored preview, so pointer positions map straight back to the unmirrored frame.
import { useRef, useState } from 'react';
import type { Pt } from '../core/homography.ts';

export function MatEditor({ w, h, corners, onChange, onTap }: {
  w: number;
  h: number;
  corners: Pt[];
  onChange: (c: Pt[]) => void;
  /** a tap away from the corner handles (video px): learn the mat colour there */
  onTap?: (p: Pt) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [pts, setPts] = useState<Pt[]>(corners);
  const drag = useRef<number>(-1);

  const toVideo = (e: React.PointerEvent) => {
    const svg = svgRef.current!;
    const m = svg.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: Math.max(0, Math.min(w, p.x)), y: Math.max(0, Math.min(h, p.y)) };
  };

  return (
    <svg
        ref={svgRef}
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="xMidYMid meet"
        className="absolute inset-0 w-full h-full touch-none"
        onPointerDown={(e) => {
          if (drag.current >= 0 || !onTap || (e.target as Element).tagName === 'circle') return;
          const p = toVideo(e);
          if (p) onTap(p);
        }}
        onPointerMove={(e) => {
          if (drag.current < 0) return;
          const p = toVideo(e);
          if (!p) return;
          const next = pts.map((q, i) => (i === drag.current ? p : q));
          setPts(next);
        }}
        onPointerUp={() => {
          if (drag.current >= 0) onChange(pts);
          drag.current = -1;
        }}
      >
        <polygon points={pts.map((p) => `${p.x},${p.y}`).join(' ')} fill="rgba(16,185,129,0.15)" stroke="#10b981" strokeWidth={w / 400} />
        {pts.map((p, i) => (
          <circle
            key={i}
            data-testid={`corner-${i}`}
            cx={p.x}
            cy={p.y}
            r={w / 45}
            fill="rgba(16,185,129,0.6)"
            stroke="white"
            strokeWidth={w / 500}
            onPointerDown={(e) => {
              (e.target as Element).setPointerCapture?.(e.pointerId);
              drag.current = i;
            }}
          />
        ))}
    </svg>
  );
}
