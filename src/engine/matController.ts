// Keeps the current mat fit: auto-fitted at every ADDRESS (warn if it moved more than a few cm,
// and offer a reset), manual corners (dragged on screen, saved) as the fallback, and a reset that
// drops the manual corners and the old fit and re-fits at once. Draws the outline and ball line.
import { applyH, type Pt } from '../core/homography.ts';
import { loadCv, type CV } from '../vision/cv.ts';
import { analyzeDivot, type DivotResult } from '../vision/divot.ts';
import { DEFAULT_MAT_COLOR, type MatColor } from '../vision/matColor.ts';
import { fitFromCorners, fitMatDebug, matShiftCm, type FitDebug, type ImageLike, type MatFit } from '../vision/matFit.ts';
import { DEFAULT_MAT, withSize, type MatProfile } from '../vision/matProfile.ts';

export const MOVE_WARN_CM = 3;

export type MatStatus = {
  fit: MatFit | null;
  source: 'auto' | 'manual' | 'none';
  /** amber: something needs attention */
  warning: string;
  /** neutral: the result of a reset or re-fit the user asked for */
  notice: string;
  /** show the Reset mat button next to the warning (mat moved, or auto disagrees with manual) */
  offerReset: boolean;
  /** why the last auto fit found nothing ('' if it found the mat) */
  reason: string;
  fitMs: number;
};

const EMPTY: MatStatus = { fit: null, source: 'none', warning: '', notice: '', offerReset: false, reason: '', fitMs: 0 };

export class MatController {
  cv: CV | null = null;
  status: MatStatus = { ...EMPTY };
  profile: MatProfile = DEFAULT_MAT;
  color: MatColor = DEFAULT_MAT_COLOR;
  /** the last auto fit with its mask and candidates (Mat debug view, diagnostics) */
  lastDebug: FitDebug | null = null;
  manual: { w: number; h: number; corners: Pt[] } | null = null;
  ballLineCm = 30;
  onChange: ((s: MatStatus) => void) | null = null;

  async init() {
    this.cv ??= await loadCv();
  }

  configure(widthCm: number, depthCm: number, ballLineCm: number, manual: MatController['manual'], color: MatColor = this.color) {
    this.profile = withSize(DEFAULT_MAT, widthCm, depthCm);
    this.color = color;
    this.ballLineCm = ballLineCm;
    this.manual = manual;
    if (this.status.fit) this.status = { ...this.status, fit: fitFromCorners(this.status.fit.corners, widthCm, depthCm, this.status.fit.method) };
    if (manual) this.useManual(manual);
    this.onChange?.(this.status);
  }

  private useManual(m: NonNullable<MatController['manual']>, warning = '') {
    this.status = { ...this.status, fit: fitFromCorners(m.corners, this.profile.widthCm, this.profile.depthCm, 'manual'), source: 'manual', warning, notice: '', offerReset: !!warning };
  }

  /** Auto fit only, nothing applied (the Mat debug view runs this live). */
  debugFit(img: ImageLike): FitDebug | null {
    if (!this.cv) return null;
    return (this.lastDebug = fitMatDebug(this.cv, img, this.profile, this.color));
  }

  /** Reset mat: forget the manual corners and the old fit, fit again now, say what came out. */
  reset(img: ImageLike | null): MatStatus {
    this.manual = null;
    this.status = { ...EMPTY };
    if (!img || !this.cv) {
      this.status.notice = this.cv ? 'Mat reset: waiting for a camera frame.' : 'Mat reset: OpenCV is still loading, the fit runs as soon as it is ready.';
      this.onChange?.(this.status);
      return this.status;
    }
    const st = this.refit(img);
    st.notice = st.fit
      ? `Mat found (${st.fit.method}, ${(10 / st.fit.pxPerCm).toFixed(1)} mm per px).`
      : `Mat not found: ${st.reason}. Open Mat debug, or drag the corners.`;
    st.warning = st.fit ? '' : st.warning;
    this.onChange?.(st);
    return st;
  }

  /** Re-fit from a full-resolution frame (at ADDRESS, or on request). */
  refit(img: ImageLike): MatStatus {
    if (!this.cv) return this.status;
    const t0 = performance.now();
    const dbg = this.debugFit(img)!;
    const auto = dbg.fit;
    const ms = performance.now() - t0;
    const prev = this.status.fit;
    if (this.manual && this.manual.w === img.width && this.manual.h === img.height) {
      const man = fitFromCorners(this.manual.corners, this.profile.widthCm, this.profile.depthCm, 'manual');
      const off = auto ? matShiftCm(man, auto) : 0;
      this.useManual(this.manual, auto && off > MOVE_WARN_CM ? `Auto fit is ${off.toFixed(0)} cm from your corners: drag them again or reset the mat.` : '');
      this.status.fitMs = ms;
      this.status.reason = dbg.reason;
    } else if (auto) {
      const moved = prev ? matShiftCm(prev, auto) : 0;
      const warn = prev && moved > MOVE_WARN_CM;
      this.status = { fit: auto, source: 'auto', warning: warn ? `Mat moved ${moved.toFixed(0)} cm since the last shot: re-fitted.` : '', notice: '', offerReset: !!warn, reason: '', fitMs: ms };
    } else {
      this.status = { ...this.status, fit: prev, source: prev ? this.status.source : 'none', warning: `Mat not found: ${dbg.reason}.`, notice: '', offerReset: !!prev, reason: dbg.reason, fitMs: ms };
    }
    this.onChange?.(this.status);
    return this.status;
  }

  divot(before: ImageLike, after: ImageLike, handedness: 'right' | 'left', wristCueDeg = 0): DivotResult | null {
    const fit = this.status.fit;
    if (!this.cv || !fit) return null;
    return analyzeDivot(this.cv, before, after, fit, this.profile, { ballLineCm: this.ballLineCm, handedness, wristCueDeg });
  }

  /** Mat outline and ball line on the (unmirrored) overlay. */
  draw(ctx: CanvasRenderingContext2D) {
    const fit = this.status.fit;
    if (!fit) return;
    ctx.lineWidth = 2;
    ctx.strokeStyle = this.status.warning ? '#fbbf24' : 'rgba(255,255,255,0.7)';
    ctx.beginPath();
    fit.corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    const a = applyH(fit.matToImage, { x: this.ballLineCm, y: 0 });
    const b = applyH(fit.matToImage, { x: this.ballLineCm, y: fit.depthCm });
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}
