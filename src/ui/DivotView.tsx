// Top-down crop of the mat after the swing, with the ball line and the fitted divot box.
// Drawn as the golfer sees it from the camera side (mirrored like the preview).
import { useEffect, useRef } from 'react';
import { TOPDOWN_PX_PER_CM, type DivotResult } from '../vision/divot.ts';

export function DivotView({ divot, ballLineCm }: { divot: DivotResult; ballLineCm: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const { width, height, data } = divot.topdown;
    c.width = width;
    c.height = height;
    const ctx = c.getContext('2d')!;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
    const k = TOPDOWN_PX_PER_CM;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ballLineCm * k, 0);
    ctx.lineTo(ballLineCm * k, height);
    ctx.stroke();
    ctx.setLineDash([]);
    if (divot.found && divot.boxCm) {
      ctx.strokeStyle = '#f97316';
      ctx.lineWidth = 3;
      ctx.beginPath();
      divot.boxCm.forEach((p, i) => (i ? ctx.lineTo(p.x * k, p.y * k) : ctx.moveTo(p.x * k, p.y * k)));
      ctx.closePath();
      ctx.stroke();
      const c0 = divot.centroidCm!;
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(c0.x * k, c0.y * k, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [divot, ballLineCm]);
  return (
    <div data-testid="divot" className="space-y-1">
      <canvas ref={ref} className="w-full rounded-lg" style={{ transform: 'scaleX(-1)' }} />
      {!divot.found && <p className="text-xs text-neutral-400">No brush mark found: thin or a miss (or the mat was not brushed back).</p>}
    </div>
  );
}
