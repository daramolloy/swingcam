// Draws a mat fit's debug picture: the mask tinted magenta, every candidate blob's hull (red =
// rejected, grey = not used), its fitted 4-gon (dashed), and the chosen quadrilateral in green
// with its corners. Used live by the Mat debug view and for mat-debug.png in the diagnostics.
import type { FitDebug } from '../vision/matFit.ts';

export function maskImageData(d: FitDebug, rgba: [number, number, number, number] = [255, 0, 200, 110]): ImageData {
  const img = new ImageData(d.width, d.height);
  for (let i = 0; i < d.mask.length; i++) if (d.mask[i]) img.data.set(rgba, i * 4);
  return img;
}

/** Draw onto a context in unmirrored image coordinates. mirrorText: the canvas is shown mirrored. */
export function drawMatDebug(ctx: CanvasRenderingContext2D, d: FitDebug, opts: { mask?: boolean; mirrorText?: boolean } = {}) {
  const lw = Math.max(1.5, d.width / 500);
  if (opts.mask !== false) {
    const tmp = document.createElement('canvas');
    tmp.width = d.width;
    tmp.height = d.height;
    tmp.getContext('2d')!.putImageData(maskImageData(d), 0, 0);
    ctx.drawImage(tmp, 0, 0);
  }
  d.candidates.forEach((c, k) => {
    const color = c.status === 'chosen' ? '#22c55e' : c.status === 'rejected' ? '#ef4444' : '#a3a3a3';
    ctx.lineWidth = lw;
    ctx.strokeStyle = color;
    ctx.setLineDash([]);
    ctx.beginPath();
    c.hull.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    if (c.quad) {
      ctx.setLineDash(c.status === 'chosen' ? [] : [lw * 4, lw * 3]);
      ctx.lineWidth = c.status === 'chosen' ? lw * 2 : lw;
      ctx.beginPath();
      c.quad.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
      if (c.status === 'chosen') {
        ctx.fillStyle = color;
        for (const p of c.quad) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, lw * 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    // candidate number at the hull's top-left, readable even when the canvas is mirrored
    const top = c.hull.reduce((a, p) => (p.y < a.y ? p : a), c.hull[0]);
    if (!top) return;
    const fs = Math.max(12, d.width / 60);
    ctx.font = `bold ${fs}px system-ui, sans-serif`;
    ctx.fillStyle = color;
    ctx.save();
    if (opts.mirrorText) {
      ctx.scale(-1, 1);
      ctx.fillText(`#${k + 1}`, -top.x - fs, top.y - fs * 0.4);
    } else ctx.fillText(`#${k + 1}`, top.x, top.y - fs * 0.4);
    ctx.restore();
  });
}
