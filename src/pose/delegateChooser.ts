// Pose timing and the automatic GPU -> CPU delegate choice. Pure logic, unit tested.
//
// The first detect() call on a delegate includes WebGL shader compilation / WASM warm-up and can
// take hundreds of ms, so it is reported separately as the warm-up. The steady state is the mean
// of the last WINDOW calls after the first WARMUP_CALLS.
// If the GPU steady state is over SLOW_MS, the CPU (WASM/XNNPACK) delegate is tried; once both are
// measured the faster one is kept and the choice is locked.

export type Delegate = 'GPU' | 'CPU';
export const SLOW_MS = 60;
export const WARMUP_CALLS = 3;
export const STEADY_CALLS = 15;
/** A GPU this slow (software WebGL, old phones: seconds per frame) is given up after EARLY_CALLS
 *  steady calls instead of STEADY_CALLS, so the app is not stuck for a minute before switching. */
export const VERY_SLOW_MS = 250;
export const EARLY_CALLS = 3;
const WINDOW = 30;

export class PoseTiming {
  warmupMs: number | null = null;
  calls = 0;
  private recent: number[] = [];

  add(ms: number) {
    this.calls++;
    if (this.calls === 1) this.warmupMs = ms;
    if (this.calls <= WARMUP_CALLS) return;
    this.recent.push(ms);
    if (this.recent.length > WINDOW) this.recent.shift();
  }

  /** Steady-state samples so far (calls after the warm-up). */
  get steadyCalls() {
    return Math.max(0, this.calls - WARMUP_CALLS);
  }

  /** Mean of the recent steady-state calls, or null before the first one. */
  get steadyMs(): number | null {
    if (!this.recent.length) return null;
    return this.recent.reduce((a, b) => a + b, 0) / this.recent.length;
  }
}

export type ChooserMode = 'auto' | 'GPU' | 'CPU';

export class DelegateChooser {
  readonly timing: Record<Delegate, PoseTiming> = { GPU: new PoseTiming(), CPU: new PoseTiming() };
  current: Delegate;
  locked: boolean;
  /** a switch was requested and the new landmarker is being created */
  pending: Delegate | null = null;

  constructor(mode: ChooserMode = 'auto', initial: Delegate = mode === 'CPU' ? 'CPU' : 'GPU') {
    this.current = initial;
    this.locked = mode !== 'auto' || initial === 'CPU';
  }

  /** Record one detect() time on the current delegate; returns a delegate to switch to, or null. */
  record(ms: number): Delegate | null {
    this.timing[this.current].add(ms);
    if (this.locked || this.pending) return null;
    const t = this.timing[this.current];
    if (this.current === 'GPU' && t.steadyCalls >= EARLY_CALLS && t.steadyCalls < STEADY_CALLS && t.steadyMs! > VERY_SLOW_MS) return (this.pending = 'CPU');
    if (t.steadyCalls < STEADY_CALLS) return null;
    const steady = t.steadyMs!;
    if (this.current === 'GPU') {
      if (steady <= SLOW_MS) {
        this.locked = true;
        return null;
      }
      return (this.pending = 'CPU');
    }
    // on CPU after a slow GPU: keep whichever is faster
    this.locked = true;
    const gpu = this.timing.GPU.steadyMs;
    if (gpu !== null && gpu < steady) return (this.pending = 'GPU');
    return null;
  }

  /** The new landmarker is ready (or failed: pass null to stay on the current one and lock). */
  switched(to: Delegate | null) {
    if (to) this.current = to;
    else this.locked = true;
    this.pending = null;
  }

  /** e.g. "GPU 120 ms (warm-up 509) · CPU 41 ms (warm-up 230) ✓CPU" */
  describe(): string {
    const part = (d: Delegate) => {
      const t = this.timing[d];
      if (!t.calls) return '';
      const s = t.steadyMs;
      return `${d} ${s === null ? '…' : s.toFixed(0) + ' ms'} (warm-up ${t.warmupMs!.toFixed(0)})`;
    };
    const parts = (['GPU', 'CPU'] as Delegate[]).map(part).filter(Boolean);
    const tail = this.pending ? ` → trying ${this.pending}` : this.timing.GPU.calls && this.timing.CPU.calls ? ` ✓${this.current}` : '';
    return (parts.join(' · ') || `${this.current} …`) + tail;
  }
}
