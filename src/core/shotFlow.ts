// What the golfer sees on the state badge: READY / ADDRESS / SWING / RESULT and, in words, what
// the app is waiting for. A thin layer over SwingStateMachine (pure, no DOM):
//
//   READY    machine IDLE: "step onto the mat", "hands together on the grip", "hold still at
//            address" ... or, for a few seconds, why the last attempt was not a swing
//   ADDRESS  machine ADDRESS: "swing when ready"
//   SWING    backswing to the after frame
//   RESULT   RESULT_S after a shot, then READY again by itself; a new address re-arms at once
//            (no tap needed)
//
// Guarantees (tests/unit/v2-shot-flow.test.ts): RESULT ends after RESULT_S, SWING after
// SWING_MAX_S (a shot the app never finished processing is dropped), and the only phase that
// lasts longer is ADDRESS, while the golfer is standing over the ball.
import type { SwingEvent, SwingStateMachine } from './swingState.ts';

export type Phase = 'READY' | 'ADDRESS' | 'SWING' | 'RESULT';

/** seconds the RESULT badge shows after a shot before READY */
export const RESULT_S = 3;
/** longest the machine may stay in PROCESS (the app calls finishProcessing() right after the shot) */
export const PROCESS_STUCK_S = 1.5;
/** longest possible SWING: backswing limit + 0.5 s, downswing limit + 0.3 s, after frame, processing */
export const SWING_MAX_S = 4.5 + 1.5 + 0.5 + PROCESS_STUCK_S + 0.5; // the 'relaxed' limits

/** seconds a "why not" reason (a rejected swing) stays on the badge line */
export const REASON_S = 5;

export const PHASE_COLOR: Record<Phase, string> = {
  READY: 'rgba(255,255,255,0.15)',
  ADDRESS: 'rgba(16,185,129,0.85)',
  SWING: 'rgba(245,158,11,0.9)',
  RESULT: 'rgba(59,130,246,0.9)',
};

export class ShotFlow {
  phase: Phase = 'READY';
  /** time the current phase started */
  since = 0;
  /** what the app waits for, in words (never empty) */
  waiting = 'step onto the mat';
  private resultUntil = -1;
  private reason = '';
  private reasonUntil = -1;
  private processSince = -1;

  update(t: number, m: SwingStateMachine, events: SwingEvent[]) {
    for (const e of events) {
      if (e.type === 'after') this.resultUntil = t + RESULT_S;
      if (e.type === 'address') this.resultUntil = -1;
      if (e.type === 'idle') this.say(t, e.reason);
    }
    // a shot the app never finished processing must not hold the machine
    if (m.state === 'PROCESS') {
      if (this.processSince < 0) this.processSince = t;
      if (t - this.processSince > PROCESS_STUCK_S) {
        m.finishProcessing();
        this.resultUntil = -1;
        this.say(t, 'that shot could not be measured');
      }
    } else this.processSince = -1;

    let phase: Phase, waiting: string;
    switch (m.state) {
      case 'ADDRESS':
        phase = 'ADDRESS';
        waiting = this.withReason(t, m.hint || 'swing when ready');
        break;
      case 'BACKSWING':
      case 'DOWNSWING':
        phase = 'SWING';
        waiting = 'swinging';
        break;
      case 'FOLLOW_THROUGH':
      case 'PROCESS':
        phase = 'SWING';
        waiting = 'measuring the shot';
        break;
      default:
        if (t < this.resultUntil) {
          phase = 'RESULT';
          waiting = 'address the ball for the next shot';
        } else {
          phase = 'READY';
          waiting = this.withReason(t, m.hint || 'step onto the mat');
        }
    }
    if (phase !== this.phase) {
      this.phase = phase;
      this.since = t;
    }
    this.waiting = waiting;
  }

  /** The golfer says the last shot was not a swing: back to READY now, re-arm on the next address. */
  notASwing(t: number, m: SwingStateMachine) {
    m.reset(t);
    this.resultUntil = -1;
    this.say(t, 'shot discarded: address the ball when ready');
    this.phase = 'READY';
    this.since = t;
    this.waiting = this.reason;
  }

  /** the live arming condition, after the last rejection while it is fresh */
  private withReason(t: number, hint: string) {
    return t < this.reasonUntil && this.reason ? `${this.reason} · ${hint}` : hint;
  }

  private say(t: number, reason: string) {
    this.reason = reason;
    this.reasonUntil = t + REASON_S;
  }
}
