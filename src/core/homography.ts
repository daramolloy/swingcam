// Planar homography helpers (pure TypeScript, no OpenCV): used for the mat's
// image <-> top-down mapping in the hot path and in tests.

export type Pt = { x: number; y: number };
/** Row-major 3x3 matrix. */
export type H3 = [number, number, number, number, number, number, number, number, number];

/** Solve A x = b by Gaussian elimination with partial pivoting (A is n x n, row-major). */
export function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) throw new Error('singular system');
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** Homography mapping src[i] -> dst[i] for four point pairs (h33 = 1). */
export function homographyFrom4(src: Pt[], dst: Pt[]): H3 {
  if (src.length !== 4 || dst.length !== 4) throw new Error('need 4 points');
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solveLinear(A, b);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function applyH(H: H3, p: Pt): Pt {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w };
}

export function invertH(H: H3): H3 {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-15) throw new Error('singular homography');
  const inv: H3 = [
    A, -(b * i - c * h), b * f - c * e,
    B, a * i - c * g, -(a * f - c * d),
    C, -(a * h - b * g), a * e - b * d,
  ];
  const s = inv[8];
  return inv.map((v) => v / det / (s / det)) as H3;
}

/** Mat rectangle corners in mat coordinates (cm), in the same order as image corners:
 *  far-left, far-right, near-right, near-left (image TL, TR, BR, BL). */
export function matRectCm(widthCm: number, depthCm: number): Pt[] {
  return [
    { x: 0, y: 0 },
    { x: widthCm, y: 0 },
    { x: widthCm, y: depthCm },
    { x: 0, y: depthCm },
  ];
}

/** Sort four points into TL, TR, BR, BL (image coordinates, y down). */
export function orderCorners(pts: Pt[]): Pt[] {
  const c = pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 });
  const byAngle = [...pts].sort((p, q) => Math.atan2(p.y - c.y, p.x - c.x) - Math.atan2(q.y - c.y, q.x - c.x));
  // atan2 order from -pi runs clockwise on screen (y down): TL, TR, BR, BL from some start.
  // TL starts the top edge: the pair of neighbours with the smallest y (x + y alone picks the
  // wrong corner when a low camera squashes the mat into a thin wide band)
  let start = 0;
  let best = Infinity;
  for (let i = 0; i < 4; i++) {
    const s = byAngle[i].y + byAngle[(i + 1) % 4].y;
    if (s < best - 1e-9) { best = s; start = i; }
  }
  return [0, 1, 2, 3].map((k) => byAngle[(start + k) % 4]);
}

/** Local scale of a homography (image px per mat cm) at a mat point, from the Jacobian. */
export function pxPerCmAt(HmatToImg: H3, p: Pt): number {
  const e = 0.5;
  const a = applyH(HmatToImg, { x: p.x - e, y: p.y });
  const b = applyH(HmatToImg, { x: p.x + e, y: p.y });
  return Math.hypot(b.x - a.x, b.y - a.y) / (2 * e);
}
