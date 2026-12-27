/** Frames per second over a sliding time window (frame timestamps in ms). */
export class FpsMeter {
  private times: number[] = [];
  private windowS: number;
  constructor(windowS = 1) {
    this.windowS = windowS;
  }

  tick(tMs: number) {
    this.times.push(tMs);
    const cut = tMs - this.windowS * 1000;
    while (this.times.length > 2 && this.times[0] < cut) this.times.shift();
  }

  get fps(): number {
    const n = this.times.length;
    if (n < 2) return 0;
    const span = this.times[n - 1] - this.times[0];
    return span > 0 ? ((n - 1) * 1000) / span : 0;
  }
}
