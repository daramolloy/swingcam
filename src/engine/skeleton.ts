import type { Landmark } from '../pose/pose.ts';

// Body connections worth drawing for a golf swing (MediaPipe indices).
export const BONES: [number, number][] = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28], [15, 17], [15, 19], [16, 18], [16, 20],
];
const JOINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

/** Draw the skeleton in unmirrored image coordinates (the canvas is mirrored by CSS with the video). */
export function drawSkeleton(ctx: CanvasRenderingContext2D, lms: Landmark[] | null, w: number, h: number, color = '#7CFFB2') {
  if (!lms) return;
  ctx.lineWidth = Math.max(2, w / 320);
  ctx.strokeStyle = color;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  for (const [a, b] of BONES) {
    const p = lms[a], q = lms[b];
    if (!p || !q || p.visibility < 0.3 || q.visibility < 0.3) continue;
    ctx.moveTo(p.x * w, p.y * h);
    ctx.lineTo(q.x * w, q.y * h);
  }
  ctx.stroke();
  const r = Math.max(2.5, w / 260);
  for (const i of JOINTS) {
    const p = lms[i];
    if (!p || p.visibility < 0.3) continue;
    ctx.beginPath();
    ctx.arc(p.x * w, p.y * h, i === 15 || i === 16 ? r * 1.6 : r, 0, Math.PI * 2);
    ctx.fill();
  }
}
