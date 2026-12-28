// A setup step that needs the golfer in position (frame check, mat lock): the golfer cannot
// walk to the screen to tap Next. Once the step has been green for LATCH_S it latches (a later
// flicker does not undo it), a COUNTDOWN_S 3-2-1 countdown shows (with a chime and a spoken cue
// on the first tick) and the step advances by itself. Next stays tappable throughout; it only
// asks to confirm when the step was never green. "Wait" stops the countdown for this step.
// Pure (no DOM, no timers): the caller feeds it the time and the check.

export const LATCH_S = 1.0;
export const COUNTDOWN_S = 3;

export type GateView = {
  /** green for LATCH_S at some point */
  latched: boolean;
  /** green at least once */
  everGreen: boolean;
  /** 3, 2, 1 during the countdown, else null */
  count: number | null;
  /** true on the one update the countdown ends: advance now */
  advance: boolean;
  /** true on the one update the countdown starts: chime and speak */
  cue: boolean;
};

export class StepGate {
  private greenSince = -1;
  private latched = false;
  private everGreen = false;
  private countFrom = -1;
  private held = false;
  private done = false;

  update(t: number, green: boolean): GateView {
    let cue = false, advance = false;
    if (green) {
      this.everGreen = true;
      if (this.greenSince < 0) this.greenSince = t;
      if (!this.latched && t - this.greenSince >= LATCH_S - 1e-9) {
        this.latched = true;
        if (!this.held) {
          this.countFrom = t;
          cue = true;
        }
      }
    } else this.greenSince = -1;
    let count: number | null = null;
    if (this.countFrom >= 0 && !this.held && !this.done) {
      const left = COUNTDOWN_S - (t - this.countFrom);
      if (left <= 1e-9) {
        this.done = true;
        advance = true;
      } else count = Math.ceil(left - 1e-9);
    }
    return { latched: this.latched, everGreen: this.everGreen, count, advance, cue };
  }

  /** "Wait": no auto-advance on this step (Next still works, with no confirmation once latched). */
  hold() {
    this.held = true;
  }

  /** Next tapped: ask "continue anyway?" only when the step was never green. */
  needsConfirm() {
    return !this.everGreen;
  }
}
