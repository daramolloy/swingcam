// The Pipeline view's pictures, one per stage, drawn onto a canvas from the stage data.
// Unmirrored image coordinates throughout (this is what the pipeline sees).
import type { Pt } from '../core/homography.ts';
import type {
  CameraData, DivotData, FlightData, Img, LaunchData, MatData, PoseData, RingData, SpeedData, Stage, SwingData,
} from '../debug/pipeline.ts';
import { KEYPOINTS } from '../debug/pipeline.ts';
import { drawMatDebug } from './matDebugDraw.ts';

const BG = '#0b0f14', TILE = '#121821', INK = '#e5e7eb', DIM = '#94a3b8';
const GREEN = '#22c55e', AMBER = '#f59e0b', RED = '#ef4444', SKY = '#38bdf8', VIOLET = '#a78bfa', ORANGE = '#fb923c';
const FONT = 'system-ui, -apple-system, Segoe UI, sans-serif';

type Box = { x: number; y: number; w: number; h: number };
type Fit = { s: number; ox: number; oy: number };

const cache = new WeakMap<Img, HTMLCanvasElement>();
function canvasOf(img: Img): HTMLCanvasElement {
  let c = cache.get(img);
  if (!c) {
    c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
    cache.set(img, c);
  }
  return c;
}

function maskCanvas(mask: Uint8Array, w: number, h: number, rgba: [number, number, number, number]): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const d = new ImageData(w, h);
  for (let i = 0; i < mask.length; i++) if (mask[i]) d.data.set(rgba, i * 4);
  c.getContext('2d')!.putImageData(d, 0, 0);
  return c;
}

function tile(ctx: CanvasRenderingContext2D, b: Box, title?: string) {
  ctx.fillStyle = TILE;
  ctx.beginPath();
  ctx.roundRect(b.x, b.y, b.w, b.h, 10);
  ctx.fill();
  if (title) label(ctx, title, b.x + 10, b.y + 20, DIM, 13, 600);
}

function label(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, color = INK, size = 13, weight = 500, align: CanvasTextAlign = 'left') {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(s, x, y);
  ctx.textAlign = 'left';
}

function pill(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, color: string) {
  ctx.font = `600 12px ${FONT}`;
  const w = ctx.measureText(s).width + 12;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y - 13, w, 18, 9);
  ctx.fill();
  ctx.fillStyle = '#0b0f14';
  ctx.fillText(s, x + 6, y);
  return w;
}

/** Draw an image letterboxed into a box; returns the image->canvas mapping. */
function drawFit(ctx: CanvasRenderingContext2D, img: Img | HTMLCanvasElement, b: Box, pad = 8): Fit {
  const w = img.width, h = img.height;
  const s = Math.min((b.w - 2 * pad) / w, (b.h - 2 * pad) / h);
  const ox = b.x + (b.w - w * s) / 2, oy = b.y + (b.h - h * s) / 2;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(img instanceof HTMLCanvasElement ? img : canvasOf(img), ox, oy, w * s, h * s);
  return { s, ox, oy };
}
const at = (f: Fit, p: Pt) => ({ x: f.ox + p.x * f.s, y: f.oy + p.y * f.s });

function arrow(ctx: CanvasRenderingContext2D, a: Pt, b: Pt, color: string, width = 2.5) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x), len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1) return;
  const head = Math.min(10, len * 0.4);
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x - head * 0.6 * Math.cos(ang), b.y - head * 0.6 * Math.sin(ang));
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(b.x - head * Math.cos(ang - 0.45), b.y - head * Math.sin(ang - 0.45));
  ctx.lineTo(b.x - head * Math.cos(ang + 0.45), b.y - head * Math.sin(ang + 0.45));
  ctx.closePath();
  ctx.fill();
}

function empty(ctx: CanvasRenderingContext2D, W: number, H: number, msg: string) {
  tile(ctx, { x: 0, y: 0, w: W, h: H });
  label(ctx, msg, W / 2, H / 2, DIM, 16, 500, 'center');
}

// -------------------------------------------------------------------------------------- stages

function camera(ctx: CanvasRenderingContext2D, d: CameraData, W: number, H: number) {
  if (!d.frame) return empty(ctx, W, H, 'no camera frame');
  const main = { x: 0, y: 0, w: W * 0.72 - 6, h: H };
  tile(ctx, main, 'Raw frame (unmirrored)');
  drawFit(ctx, d.frame, { ...main, y: main.y + 24, h: main.h - 24 });
  const side = { x: W * 0.72 + 6, y: 0, w: W * 0.28 - 6, h: H };
  tile(ctx, side, 'Brightness');
  const hb = { x: side.x + 12, y: side.y + 40, w: side.w - 24, h: side.h * 0.45 };
  const max = Math.max(...d.histogram, 1e-6);
  d.histogram.forEach((v, i) => {
    const bw = hb.w / d.histogram.length;
    const bh = (v / max) * hb.h;
    ctx.fillStyle = i < 2 ? '#64748b' : i > 30 ? AMBER : SKY;
    ctx.fillRect(hb.x + i * bw, hb.y + hb.h - bh, bw - 1, bh);
  });
  const mx = hb.x + (d.meanLuma / 255) * hb.w;
  ctx.strokeStyle = INK;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(mx, hb.y);
  ctx.lineTo(mx, hb.y + hb.h);
  ctx.stroke();
  ctx.setLineDash([]);
  let y = hb.y + hb.h + 30;
  for (const [k, v] of [['mean', `${d.meanLuma.toFixed(0)} / 255`], ['black', `${d.darkPct.toFixed(1)} %`], ['blown out', `${d.clipPct.toFixed(1)} %`]] as const) {
    label(ctx, k, side.x + 12, y, DIM);
    label(ctx, v, side.x + side.w - 12, y, INK, 13, 600, 'right');
    y += 22;
  }
  const hint = d.meanLuma < 60 ? 'Dark: add light for 60 fps' : d.clipPct > 5 ? 'Bright areas blown out' : 'Exposure looks fine';
  label(ctx, hint, side.x + 12, y + 8, d.meanLuma < 60 || d.clipPct > 5 ? AMBER : GREEN, 13, 600);
}

const BONES: [number, number][] = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [0, 11], [0, 12]];
const visColor = (v: number) => (v >= 0.8 ? GREEN : v >= 0.5 ? AMBER : RED);

function pose(ctx: CanvasRenderingContext2D, d: PoseData, W: number, H: number) {
  if (!d.image) return empty(ctx, W, H, 'no pose data');
  const main = { x: 0, y: 0, w: W * 0.72 - 6, h: H };
  tile(ctx, main, 'Keypoints and skeleton');
  const f = drawFit(ctx, d.image, { ...main, y: 24, h: H - 24 });
  const lm = d.landmarks;
  const side = { x: W * 0.72 + 6, y: 0, w: W * 0.28 - 6, h: H };
  tile(ctx, side, 'Confidence per point');
  if (!lm) {
    label(ctx, 'no person found', main.w / 2, H / 2, RED, 18, 700, 'center');
    return;
  }
  const P = (i: number) => at(f, { x: lm[i].x * d.image!.width, y: lm[i].y * d.image!.height });
  ctx.lineWidth = 3;
  for (const [a, b] of BONES) {
    ctx.strokeStyle = 'rgba(124,255,178,0.85)';
    ctx.beginPath();
    const p = P(a), q = P(b);
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.stroke();
  }
  for (const [i] of KEYPOINTS) {
    const p = P(i);
    ctx.fillStyle = visColor(lm[i].visibility);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0b0f14';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  let y = 46;
  const rowH = Math.min(22, (H - 56) / KEYPOINTS.length);
  for (const [i, name] of KEYPOINTS) {
    const v = lm[i].visibility;
    label(ctx, name, side.x + 12, y, DIM, 12);
    const bx = side.x + side.w * 0.5, bw = side.w * 0.5 - 50;
    ctx.fillStyle = '#1f2937';
    ctx.fillRect(bx, y - 9, bw, 8);
    ctx.fillStyle = visColor(v);
    ctx.fillRect(bx, y - 9, bw * Math.max(0, Math.min(1, v)), 8);
    label(ctx, `${(100 * v).toFixed(0)}%`, side.x + side.w - 10, y, INK, 12, 600, 'right');
    y += rowH;
  }
}

const STATE_COLOR: Record<string, string> = { IDLE: '#334155', ADDRESS: '#10b981', BACKSWING: '#f59e0b', DOWNSWING: '#f97316', FOLLOW_THROUGH: '#38bdf8', PROCESS: '#6366f1' };

function swing(ctx: CanvasRenderingContext2D, d: SwingData, W: number, H: number) {
  const tr = d.trace.filter((p) => Number.isFinite(p.y));
  if (tr.length < 2) return empty(ctx, W, H, 'no hand trace yet');
  tile(ctx, { x: 0, y: 0, w: W, h: H }, 'Hand height and swing states');
  const plot = { x: 50, y: 40, w: W - 70, h: H - 120 };
  const t0 = tr[0].t, t1 = tr[tr.length - 1].t;
  const X = (t: number) => plot.x + ((t - t0) / Math.max(1e-6, t1 - t0)) * plot.w;
  const ys = tr.map((p) => p.y);
  const yMin = Math.min(...ys), yMax = Math.max(...ys), pad = (yMax - yMin) * 0.1 + 1e-3;
  const Y = (y: number) => plot.y + ((y - (yMin - pad)) / (yMax - yMin + 2 * pad)) * plot.h; // image y down = lower hands
  // state strip
  const sy = plot.y + plot.h + 14;
  for (let i = 1; i < d.trace.length; i++) {
    const a = d.trace[i - 1], b = d.trace[i];
    if (b.t < t0 || a.t > t1) continue;
    ctx.fillStyle = STATE_COLOR[a.state] ?? '#334155';
    ctx.fillRect(X(a.t), sy, Math.max(1, X(b.t) - X(a.t)), 14);
  }
  let lx = plot.x;
  for (const st of ['ADDRESS', 'BACKSWING', 'DOWNSWING', 'FOLLOW_THROUGH']) {
    ctx.fillStyle = STATE_COLOR[st];
    ctx.fillRect(lx, sy + 28, 10, 10);
    label(ctx, st.toLowerCase().replace('_', '-'), lx + 14, sy + 37, DIM, 11);
    lx += 110;
  }
  // axes
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  ctx.strokeRect(plot.x, plot.y, plot.w, plot.h);
  label(ctx, 'hands high', 8, plot.y + 12, DIM, 11);
  label(ctx, 'low', 8, plot.y + plot.h, DIM, 11);
  label(ctx, `${(t1 - t0).toFixed(1)} s`, plot.x + plot.w, plot.y + plot.h + 50, DIM, 11, 500, 'right');
  // trace
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  tr.forEach((p, i) => (i ? ctx.lineTo(X(p.t), Y(p.y)) : ctx.moveTo(X(p.t), Y(p.y))));
  ctx.stroke();
  // events
  const names: Record<string, string> = { address: 'address', takeaway: 'takeaway', top: 'top', impact: 'impact', after: 'finish' };
  const colors: Record<string, string> = { address: GREEN, takeaway: SKY, top: AMBER, impact: RED, after: VIOLET };
  const t = d.timing;
  const marks: [string, number][] = t
    ? [['address', t.addressT], ['takeaway', t.takeawayT], ['top', t.topT], ['impact', t.impactT], ...(d.events.filter((e) => e.type === 'after').slice(-1).map((e) => ['after', e.t]) as [string, number][])]
    : d.events.filter((e) => names[e.type]).map((e) => [e.type, e.t]);
  marks.forEach(([k, tt], i) => {
    if (tt < t0 || tt > t1) return;
    ctx.strokeStyle = colors[k];
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(X(tt), plot.y);
    ctx.lineTo(X(tt), plot.y + plot.h);
    ctx.stroke();
    ctx.setLineDash([]);
    pill(ctx, names[k], Math.min(X(tt) + 4, plot.x + plot.w - 70), plot.y + 18 + (i % 2) * 22, colors[k]);
  });
  if (t) {
    const s = `tempo ${t.tempo.toFixed(2)} : 1   (${t.backswingS.toFixed(2)} s back, ${t.downswingS.toFixed(2)} s down)`;
    label(ctx, s, plot.x + plot.w - 10, plot.y + plot.h - 12, INK, 15, 700, 'right');
  }
}

function ring(ctx: CanvasRenderingContext2D, d: RingData, W: number, H: number) {
  if (!d.frames.length) return empty(ctx, W, H, 'no frames captured yet');
  tile(ctx, { x: 0, y: 0, w: W, h: H }, `Filmstrip · ${d.count ?? d.frames.length} frames buffered, ${Math.min(18, d.frames.length)} shown`);
  const nearest = (t: number | null) => (t === null ? -1 : d.frames.reduce((bi, f, i) => (Math.abs(f.t - t) < Math.abs(d.frames[bi].t - t) ? i : bi), 0));
  const marks = new Map<number, [string, string]>();
  const bi = nearest(d.beforeT), ii = nearest(d.impactT), ai = nearest(d.afterT);
  if (bi >= 0) marks.set(bi, ['before', SKY]);
  if (ii >= 0) marks.set(ii, ['impact', RED]);
  if (ai >= 0) marks.set(ai, ['after', GREEN]);
  const cols = 6, rows = 3, n = cols * rows;
  const pick = new Set<number>(marks.keys());
  for (let k = 0; pick.size < Math.min(n, d.frames.length) && k < n * 4; k++) pick.add(Math.round((k / (n - 1)) * (d.frames.length - 1)) % d.frames.length);
  const idx = [...pick].sort((a, b) => a - b).slice(0, n);
  const cw = (W - 20) / cols, ch = (H - 40) / rows;
  idx.forEach((fi, k) => {
    const c = k % cols, r = Math.floor(k / cols);
    const b = { x: 10 + c * cw, y: 32 + r * ch, w: cw, h: ch };
    const f = drawFit(ctx, d.frames[fi].image, b, 5);
    const iw = d.frames[fi].image.width * f.s, ih = d.frames[fi].image.height * f.s;
    const m = marks.get(fi);
    if (m) {
      ctx.strokeStyle = m[1];
      ctx.lineWidth = 3;
      ctx.strokeRect(f.ox, f.oy, iw, ih);
      pill(ctx, m[0], f.ox + 4, f.oy + 16, m[1]);
    }
    label(ctx, `${d.frames[fi].t.toFixed(2)} s`, f.ox + iw - 4, f.oy + ih - 5, INK, 11, 600, 'right');
  });
}

function mat(ctx: CanvasRenderingContext2D, d: MatData, W: number, H: number) {
  if (!d.frame) return empty(ctx, W, H, 'no frame');
  const left = { x: 0, y: 0, w: W * 0.58 - 6, h: H };
  tile(ctx, left, 'Mask, candidates, chosen quadrilateral');
  if (d.debug) {
    const c = canvasOf(d.frame);
    const tmp = document.createElement('canvas');
    tmp.width = c.width;
    tmp.height = c.height;
    const tctx = tmp.getContext('2d')!;
    tctx.drawImage(c, 0, 0);
    drawMatDebug(tctx, d.debug);
    if (d.manual && d.fit) {
      tctx.strokeStyle = SKY;
      tctx.lineWidth = Math.max(2, c.width / 400);
      tctx.beginPath();
      d.fit.corners.forEach((p, i) => (i ? tctx.lineTo(p.x, p.y) : tctx.moveTo(p.x, p.y)));
      tctx.closePath();
      tctx.stroke();
    }
    drawFit(ctx, tmp, { ...left, y: 24, h: H - 24 });
  } else drawFit(ctx, d.frame, { ...left, y: 24, h: H - 24 });
  const right = { x: W * 0.58 + 6, y: 0, w: W * 0.42 - 6, h: H };
  tile(ctx, right, 'Top-down warp');
  if (!d.topdown || !d.fit) {
    label(ctx, 'no mat fit', right.x + right.w / 2, H / 2, RED, 16, 700, 'center');
    return;
  }
  const f = drawFit(ctx, d.topdown, { ...right, y: 30, h: H - 80 }, 14);
  const ppc = d.ppcTopdown;
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 1;
  for (let x = 10; x < d.fit.widthCm; x += 10) {
    const a = at(f, { x: x * ppc, y: 0 }), b = at(f, { x: x * ppc, y: d.fit.depthCm * ppc });
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  for (let y = 10; y < d.fit.depthCm; y += 10) {
    const a = at(f, { x: 0, y: y * ppc }), b = at(f, { x: d.fit.widthCm * ppc, y: y * ppc });
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  const by = H - 30, bx = right.x + 16, bl = 10 * ppc * f.s;
  ctx.fillStyle = INK;
  ctx.fillRect(bx, by, bl, 4);
  label(ctx, '10 cm', bx + bl + 8, by + 6, INK, 12, 600);
  label(ctx, `${(10 / d.fit.pxPerCm).toFixed(2)} mm per camera px · grid 10 cm`, right.x + right.w - 12, by + 6, DIM, 12, 500, 'right');
}

function heat(drop: Float32Array, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const d = new ImageData(w, h);
  for (let i = 0; i < drop.length; i++) {
    const v = Math.max(0, Math.min(1, drop[i] / 0.2));
    // dark blue -> magenta -> yellow
    d.data[i * 4] = Math.round(30 + 225 * Math.min(1, v * 1.6));
    d.data[i * 4 + 1] = Math.round(20 + 220 * Math.max(0, v - 0.55) / 0.45);
    d.data[i * 4 + 2] = Math.round(70 + 120 * Math.sin(Math.min(1, v * 1.4) * Math.PI));
    d.data[i * 4 + 3] = 255;
  }
  c.getContext('2d')!.putImageData(d, 0, 0);
  return c;
}

function divot(ctx: CanvasRenderingContext2D, d: DivotData, W: number, H: number) {
  const g = d.debug;
  if (!g || !g.before || !g.after) return empty(ctx, W, H, d.result ? 'no divot data' : 'no swing yet');
  const cw = (W - 12) / 3, ch = (H - 6) / 2;
  const tiles: Box[] = [0, 1, 2, 3, 4, 5].map((k) => ({ x: (k % 3) * (cw + 6), y: Math.floor(k / 3) * (ch + 6), w: cw, h: ch }));
  const titles = ['Before (top-down)', 'After', `Excess-green drop`, `Threshold > ${g.threshold}`, 'Cleaned (open, close)', 'Blob, ball line, low point'];
  tiles.forEach((b, i) => tile(ctx, b, titles[i]));
  const inner = (b: Box) => ({ ...b, y: b.y + 22, h: b.h - 22 });
  drawFit(ctx, g.before, inner(tiles[0]));
  drawFit(ctx, g.after, inner(tiles[1]));
  drawFit(ctx, heat(g.drop!, g.width!, g.height!), inner(tiles[2]));
  drawFit(ctx, maskCanvas(g.raw!, g.width!, g.height!, [255, 255, 255, 255]), inner(tiles[3]));
  drawFit(ctx, maskCanvas(g.cleaned ?? g.raw!, g.width!, g.height!, [255, 255, 255, 255]), inner(tiles[4]));
  const f = drawFit(ctx, g.after, inner(tiles[5]));
  const ppc = g.ppc!;
  const side = d.handedness === 'right' ? 1 : -1;
  // ball line
  const a = at(f, { x: d.ballLineCm * ppc, y: 0 }), b = at(f, { x: d.ballLineCm * ppc, y: g.height! });
  ctx.strokeStyle = INK;
  ctx.setLineDash([6, 5]);
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  ctx.setLineDash([]);
  label(ctx, 'ball', a.x + 4, a.y + 14, INK, 11, 600);
  const r = d.result;
  if (r?.found && g.boxPx) {
    ctx.strokeStyle = AMBER;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    g.boxPx.forEach((p, i) => { const q = at(f, p); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
    ctx.closePath();
    ctx.stroke();
    const c = at(f, { x: r.centroidCm!.x * ppc, y: r.centroidCm!.y * ppc });
    ctx.fillStyle = RED;
    ctx.beginPath(); ctx.arc(c.x, c.y, 5, 0, Math.PI * 2); ctx.fill();
    // path arrow along the divot, pointing at the target
    const ang = (r.pathDeg! * Math.PI) / 180;
    const L = 0.6 * (r.lengthCm! * ppc * f.s);
    arrow(ctx, { x: c.x - side * L * Math.cos(ang) * 0.6, y: c.y - L * Math.sin(ang) * 0.6 }, { x: c.x + side * L * Math.cos(ang), y: c.y + L * Math.sin(ang) }, SKY, 3);
    const t5 = tiles[5];
    label(ctx, `low point ${r.lowPointCm! >= 0 ? '+' : ''}${r.lowPointCm!.toFixed(1)} cm · path ${r.pathDeg! >= 0 ? '+' : ''}${r.pathDeg!.toFixed(1)}° · face ${r.faceDeg! >= 0 ? '+' : ''}${r.faceDeg!.toFixed(1)}°`, t5.x + 10, t5.y + t5.h - 10, INK, 12, 600);
    label(ctx, 'estimates', t5.x + t5.w - 10, t5.y + 20, DIM, 11, 500, 'right');
  } else {
    const t5 = tiles[5];
    label(ctx, 'no divot found', t5.x + t5.w / 2, t5.y + t5.h / 2, AMBER, 15, 700, 'center');
  }
}

function speed(ctx: CanvasRenderingContext2D, d: SpeedData, W: number, H: number) {
  if (!d.frames.length) return empty(ctx, W, H, 'no impact frames');
  const top = { x: 0, y: 0, w: W, h: H * 0.36 };
  tile(ctx, top, 'Frames around impact (clubhead sightings in red)');
  const impactT = d.diff?.t ?? d.frames[Math.floor(d.frames.length / 2)].t;
  const near = [...d.frames].sort((a, b) => Math.abs(a.t - impactT) - Math.abs(b.t - impactT)).slice(0, 6).sort((a, b) => a.t - b.t);
  const cw = (W - 20) / near.length;
  near.forEach((fr, i) => {
    const f = drawFit(ctx, fr.image, { x: 10 + i * cw, y: 26, w: cw, h: top.h - 28 }, 3);
    const s = d.sightings.find((p) => Math.abs(p.t - fr.t) < 1e-6);
    if (s) {
      const q = at(f, s.px);
      ctx.strokeStyle = RED;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(q.x, q.y, 6, 0, Math.PI * 2); ctx.stroke();
    }
    label(ctx, `${fr.t.toFixed(3)} s`, f.ox + 4, f.oy + 14, INK, 11, 600);
  });
  const bot = { x: 0, y: H * 0.36 + 6, w: W * 0.62, h: H * 0.64 - 6 };
  tile(ctx, bot, 'Darker than before, in the mat band');
  const fr = d.frames.find((x) => Math.abs(x.t - (d.diff?.t ?? -1)) < 1e-6) ?? near[0];
  const f = drawFit(ctx, fr.image, { ...bot, y: bot.y + 22, h: bot.h - 22 });
  if (d.diff) {
    ctx.globalAlpha = 0.85;
    drawFit(ctx, maskCanvas(d.diff.mask, d.diff.width, d.diff.height, [255, 60, 60, 255]), { ...bot, y: bot.y + 22, h: bot.h - 22 });
    ctx.globalAlpha = 1;
    const a = at(f, { x: 0, y: d.diff.y0 }), b = at(f, { x: d.diff.width, y: d.diff.y1 });
    ctx.strokeStyle = SKY;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.setLineDash([]);
  }
  // the sighting track
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 2;
  ctx.beginPath();
  d.sightings.forEach((s, i) => { const q = at(f, s.px); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
  ctx.stroke();
  for (const s of d.sightings) { const q = at(f, s.px); ctx.fillStyle = AMBER; ctx.beginPath(); ctx.arc(q.x, q.y, 3.5, 0, Math.PI * 2); ctx.fill(); }
  const side = { x: W * 0.62 + 6, y: H * 0.36 + 6, w: W * 0.38 - 6, h: H * 0.64 - 6 };
  tile(ctx, side, 'Club speed');
  const c = d.choice;
  label(ctx, `${d.clubMps.toFixed(1)} m/s`, side.x + 16, side.y + 70, INK, 34, 800);
  label(ctx, `${(d.clubMps * 2.236936).toFixed(0)} mph · from the ${c?.source ?? '—'} (estimate)`, side.x + 16, side.y + 96, DIM, 13);
  const rows: [string, string][] = [
    ['clubhead track', c?.clubhead?.speedMps != null ? `${c.clubhead.speedMps.toFixed(1)} m/s` : `— (${c?.clubhead?.sightings ?? 0} sightings)`],
    ['wrist fallback', c?.wristMps != null ? `${c.wristMps.toFixed(1)} m/s` : '—'],
    ['club default', c ? `${c.defaultMps.toFixed(1)} m/s` : '—'],
    ['calibration', `× ${d.calibration.toFixed(2)}`],
  ];
  rows.forEach(([k, v], i) => {
    label(ctx, k, side.x + 16, side.y + 135 + i * 24, DIM, 13);
    label(ctx, v, side.x + side.w - 16, side.y + 135 + i * 24, INK, 13, 600, 'right');
  });
}

function launch(ctx: CanvasRenderingContext2D, d: LaunchData, W: number, H: number) {
  const e = d.estimate;
  if (!e) return empty(ctx, W, H, 'no swing yet');
  const L = e.launch;
  const left = { x: 0, y: 0, w: W / 2 - 3, h: H };
  tile(ctx, left, 'From above: path, face, start direction');
  const c = { x: left.x + left.w / 2, y: left.y + left.h - 60 };
  const R = left.h * 0.62;
  const dir = (deg: number) => ({ x: c.x + R * Math.sin((deg * Math.PI) / 180), y: c.y - R * Math.cos((deg * Math.PI) / 180) });
  ctx.strokeStyle = '#475569';
  ctx.setLineDash([6, 6]);
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(c.x, c.y + 30); ctx.lineTo(c.x, c.y - R - 10); ctx.stroke();
  ctx.setLineDash([]);
  label(ctx, 'target', c.x + 6, c.y - R - 2, DIM, 11);
  const k = 2.5; // exaggerate the small angles so they can be seen
  const pa = (d.pathDeg * k * Math.PI) / 180;
  arrow(ctx, { x: c.x - 40 * Math.sin(pa), y: c.y + 40 * Math.cos(pa) }, dir(d.pathDeg * k), SKY, 3);
  const fa = (d.faceDeg * k * Math.PI) / 180;
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(c.x - 50 * Math.cos(fa), c.y - 50 * Math.sin(fa)); ctx.lineTo(c.x + 50 * Math.cos(fa), c.y + 50 * Math.sin(fa)); ctx.stroke();
  arrow(ctx, c, dir(L.hlaDeg * k), INK, 2.5);
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(c.x, c.y, 6, 0, Math.PI * 2); ctx.fill();
  let ly = left.y + 44;
  for (const [col, s] of [[SKY, `path ${d.pathDeg >= 0 ? '+' : ''}${d.pathDeg.toFixed(1)}°`], [AMBER, `face ${d.faceDeg >= 0 ? '+' : ''}${d.faceDeg.toFixed(1)}°`], [INK, `start (HLA) ${L.hlaDeg >= 0 ? '+' : ''}${L.hlaDeg.toFixed(1)}°`]] as const) {
    ctx.fillStyle = col;
    ctx.fillRect(left.x + 14, ly - 9, 12, 4);
    label(ctx, s, left.x + 32, ly, INK, 13, 600);
    ly += 20;
  }
  label(ctx, 'angles drawn ×2.5', left.x + left.w - 12, left.y + left.h - 12, DIM, 11, 500, 'right');
  const right = { x: W / 2 + 3, y: 0, w: W / 2 - 3, h: H };
  tile(ctx, right, 'From the side: launch and spin');
  const g = { x: right.x + 40, y: right.y + right.h - 70 };
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(right.x + 20, g.y); ctx.lineTo(right.x + right.w - 20, g.y); ctx.stroke();
  const va = (L.vlaDeg * Math.PI) / 180;
  const len = right.w * 0.7;
  arrow(ctx, g, { x: g.x + len * Math.cos(va), y: g.y - len * Math.sin(va) }, GREEN, 3);
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(g.x, g.y, 60, -va, 0); ctx.stroke();
  label(ctx, `VLA ${L.vlaDeg.toFixed(1)}°`, g.x + 66, g.y - 8, GREEN, 13, 700);
  // backspin arrow round the ball
  const bc = { x: g.x, y: g.y - 14 };
  ctx.strokeStyle = VIOLET;
  ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(bc.x, bc.y, 18, Math.PI * 0.2, Math.PI * 1.6); ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(bc.x, bc.y, 8, 0, Math.PI * 2); ctx.fill();
  const rows: [string, string][] = [
    ['ball speed', `${L.ballSpeedMps.toFixed(1)} m/s (${(L.ballSpeedMps * 2.236936).toFixed(0)} mph)`],
    ['smash', e.smash.toFixed(2)],
    ['spin', `${L.spinRpm.toFixed(0)} rpm`],
    ['spin axis', `${L.spinAxisDeg >= 0 ? '+' : ''}${L.spinAxisDeg.toFixed(1)}°`],
    ['strike · shape', `${e.strike} · ${e.shape}`],
  ];
  rows.forEach(([k2, v], i) => {
    label(ctx, k2, right.x + 16, right.y + 50 + i * 22, DIM, 13);
    label(ctx, v, right.x + right.w - 16, right.y + 50 + i * 22, INK, 13, 600, 'right');
  });
}

function flight(ctx: CanvasRenderingContext2D, d: FlightData, W: number, H: number) {
  const fl = d.flight;
  if (!fl) return empty(ctx, W, H, 'no flight yet');
  const pts = fl.points;
  const maxX = Math.max(...pts.map((p) => p.x), 1);
  const side = { x: 0, y: 0, w: W, h: H * 0.58 - 3 };
  const top = { x: 0, y: H * 0.58 + 3, w: W, h: H * 0.42 - 3 };
  tile(ctx, side, 'Side view (height)');
  tile(ctx, top, 'Top view (offline)');
  const px0 = 40, pxw = W - 80;
  const sx = pxw / maxX;
  const sy = Math.min(sx * 2.5, (side.h - 60) / Math.max(fl.apexM, 1)); // height exaggerated up to 2.5x
  const S = (p: { x: number; y: number }) => ({ x: px0 + p.x * sx, y: side.y + side.h - 24 - p.y * sy });
  const maxZ = Math.max(...pts.map((p) => Math.abs(p.z)), maxX * 0.06);
  const sz = Math.min(sx * 2.5, (top.h - 40) / 2 / maxZ);
  const T = (p: { x: number; z: number }) => ({ x: px0 + p.x * sx, y: top.y + top.h / 2 + 4 + p.z * sz });
  // ground and target line
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(px0, side.y + side.h - 24); ctx.lineTo(px0 + pxw, side.y + side.h - 24); ctx.stroke();
  ctx.setLineDash([6, 6]);
  ctx.beginPath(); ctx.moveTo(px0, top.y + top.h / 2 + 4); ctx.lineTo(px0 + pxw, top.y + top.h / 2 + 4); ctx.stroke();
  ctx.setLineDash([]);
  for (const map of [S, T] as ((p: { x: number; y: number; z: number }) => Pt)[]) {
    ctx.strokeStyle = GREEN;
    ctx.lineWidth = 3;
    ctx.beginPath();
    pts.forEach((p, i) => { const q = map(p); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
    ctx.stroke();
  }
  // force arrows (accelerations, m/s^2) on the side view; Magnus also on the top view
  const K = 3.2; // px per m/s^2
  for (const a of d.arrows) {
    const o = S(a.p);
    arrow(ctx, o, { x: o.x, y: o.y - a.f.gravity.y * K }, RED, 2.2);
    arrow(ctx, o, { x: o.x + a.f.drag.x * K, y: o.y - a.f.drag.y * K }, ORANGE, 2.2);
    arrow(ctx, o, { x: o.x + a.f.magnus.x * K, y: o.y - a.f.magnus.y * K }, VIOLET, 2.2);
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(o.x, o.y, 3.5, 0, Math.PI * 2); ctx.fill();
    const t = T(a.p);
    arrow(ctx, t, { x: t.x + a.f.magnus.x * K, y: t.y + a.f.magnus.z * K * 4 }, VIOLET, 2);
  }
  let lx = W - 300;
  for (const [c, s] of [[RED, 'gravity'], [ORANGE, 'drag'], [VIOLET, 'Magnus lift']] as const) {
    ctx.fillStyle = c;
    ctx.fillRect(lx, side.y + 34, 14, 4);
    label(ctx, s, lx + 18, side.y + 40, INK, 12, 600);
    lx += 95;
  }
  const apex = pts.reduce((a, p) => (p.y > a.y ? p : a), pts[0]);
  const ap = S(apex);
  label(ctx, `apex ${fl.apexM.toFixed(fl.apexM < 10 ? 1 : 0)} m`, ap.x, ap.y - 10, INK, 12, 700, 'center');
  const land = S(pts[pts.length - 1]);
  label(ctx, `carry ${fl.carryM.toFixed(fl.carryM < 10 ? 1 : 0)} m`, land.x, land.y - 10, INK, 12, 700, 'right');
  const lt = T(pts[pts.length - 1]);
  label(ctx, `${fl.offlineM >= 0 ? 'right' : 'left'} ${Math.abs(fl.offlineM).toFixed(1)} m`, lt.x, lt.y + (fl.offlineM >= 0 ? 18 : -10), INK, 12, 700, 'right');
  label(ctx, 'heights and offline drawn up to ×2.5 · arrows: acceleration, 3.2 px per m/s²', W - 14, top.y + 20, DIM, 11, 500, 'right');
}

/** Draw a stage's picture into the canvas (CSS size × devicePixelRatio). */
export function drawStage(canvas: HTMLCanvasElement, stage: Stage) {
  const W = canvas.width, H = canvas.height;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  const d = stage.data as never;
  switch (stage.id) {
    case 'camera': return camera(ctx, d, W, H);
    case 'pose': return pose(ctx, d, W, H);
    case 'swing': return swing(ctx, d, W, H);
    case 'ring': return ring(ctx, d, W, H);
    case 'mat': return mat(ctx, d, W, H);
    case 'divot': return divot(ctx, d, W, H);
    case 'speed': return speed(ctx, d, W, H);
    case 'launch': return launch(ctx, d, W, H);
    case 'flight': return flight(ctx, d, W, H);
  }
}

export const STATUS_COLOR: Record<string, string> = { green: GREEN, amber: AMBER, red: RED, idle: '#64748b' };
