// Keeps the current mat fit: auto-fitted at every ADDRESS (warn if it moved more than a few cm,
// and offer a reset), manual corners (dragged on screen, saved) as the fallback, and a reset that
// drops the manual corners and the old fit and re-fits at once. Draws the outline and ball line.
import { applyH, type Pt } from '../core/homography.ts';
import { loadCv, type CV } from '../vision/cv.ts';
import { analyzeDivot, type DivotResult } from '../vision/divot.ts';
import { DEFAULT_MAT_COLOR, type MatColor } from '../vision/matColor.ts';
import { fitFromCorners, fitMatDebug, matShiftCm, type FitDebug, type ImageLike, type MatFit } from '../vision/matFit.ts';
import { DEFAULT_MAT, withSize, type MatProfile } from '../vision/matProfile.ts';
import { canonicalize, learnMatColors, type CustomMat } from '../vision/customMat.ts';
import { fitMatRobust } from '../vision/illumination.ts';

export const MOVE_WARN_CM = 3;
const VARIANTS = ['raw', 'flat', 'flat+wb'] as const;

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
  /** custom mat colour learned from a tap; null = the default green-and-white mat */
  customMat: CustomMat | null = null;

  /** frame as the default mat would look (identity for the default mat) */
  private prep = (img: ImageLike): ImageLike => (this.customMat ? canonicalize(img, this.customMat) : img);

  /** Learn a custom mat colour from a tap (image px) and re-fit. Returns false if the tap was unusable. */
  learnFromTap(img: ImageLike, x: number, y: number): boolean {
    const m = learnMatColors(img, x, y);
    if (!m) return false;
    this.customMat = m;
    this.refit(img);
    return true;
  }

  async init() {
    this.cv ??= await loadCv();
  }

  /** false in no-mat mode: no fitting, no divot */
  enabled = true;
  private searchTurn = 0;
  /** the Reset mat result stays readable for a while: the re-fit at the next address keeps it */
  private noticeUntil = 0;
  private keptNotice() { return performance.now() < this.noticeUntil ? this.status.notice : ''; }

  configure(widthCm: number, depthCm: number, ballLineCm: number, manual: MatController['manual'], matMode: 'mat' | 'noMat' = 'mat', customMat: CustomMat | null = null, color: MatColor = this.color) {
    this.enabled = matMode === 'mat';
    this.customMat = customMat;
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
    this.noticeUntil = performance.now() + 10_000;
    this.onChange?.(st);
    return st;
  }

  /** Re-fit from a full-resolution frame (at ADDRESS, or on request). `search`: the periodic
   *  look for a missing mat from the frame loop: one variant per call (raw, flattened,
   *  white-balanced in turn) so a frame never pays for all three. */
  refit(img: ImageLike, search = false): MatStatus {
    if (!this.cv || !this.enabled) return this.status;
    const t0 = performance.now();
    // raw, illumination-flattened and white-balanced variants; the cleanest fit wins (the colour
    // fit of each variant runs with its debug intermediates; lastDebug is the last one tried)
    const only = search ? VARIANTS[this.searchTurn++ % VARIANTS.length] : undefined;
    let dbg: FitDebug = { reason: '' } as FitDebug;
    const fit = (cv: CV, im: ImageLike, p: MatProfile) => (dbg = this.lastDebug = fitMatDebug(cv, im, p, this.color)).fit;
    const robust = fitMatRobust(this.cv, img, this.profile, { prep: this.prep, only, fit });
    const auto = robust.fit;
    if (auto) dbg.reason = '';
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
      this.status = { fit: auto, source: 'auto', warning: warn ? `Mat moved ${moved.toFixed(0)} cm since the last shot: re-fitted.` : '', notice: this.keptNotice(), offerReset: !!warn, reason: '', fitMs: ms };
    } else {
      this.status = { ...this.status, fit: prev, source: prev ? this.status.source : 'none', warning: `Mat not found: ${dbg.reason}.`, notice: this.keptNotice(), offerReset: !!prev, reason: dbg.reason, fitMs: ms };
    }
    this.onChange?.(this.status);
    return this.status;
  }

  divot(before: ImageLike, after: ImageLike, handedness: 'right' | 'left', wristCueDeg = 0): DivotResult | null {
    const fit = this.status.fit;
    if (!this.cv || !fit) return null;
    return analyzeDivot(this.cv, this.prep(before), this.prep(after), fit, this.profile, { ballLineCm: this.ballLineCm, handedness, wristCueDeg });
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
