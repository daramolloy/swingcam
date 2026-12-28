// Ring buffer of frames sized in seconds: capacity = seconds * maxFps + 1 slots, allocated
// once up front (canvases in the app), so the hot loop never allocates. At 30 fps it simply
// keeps the same number of seconds with half the slots in use.

export type RingItem<S> = { t: number; slot: S };

export class FrameRing<S> {
  readonly seconds: number;
  private slots: S[];
  private times: Float64Array;
  private head = 0; // next write index
  private count = 0;
  frozen = false;

  constructor(seconds: number, maxFps: number, makeSlot: (i: number) => S) {
    this.seconds = seconds;
    const n = Math.ceil(seconds * maxFps) + 1;
    this.slots = Array.from({ length: n }, (_, i) => makeSlot(i));
    this.times = new Float64Array(n);
  }

  get capacity() {
    return this.slots.length;
  }

  /** Write a frame at time t into the next slot. Returns false when frozen. */
  push(t: number, write: (slot: S) => void): boolean {
    if (this.frozen) return false;
    if (this.count && t < this.times[(this.head - 1 + this.capacity) % this.capacity]) this.clear();
    const slot = this.slots[this.head];
    write(slot);
    this.times[this.head] = t;
    this.head = (this.head + 1) % this.capacity;
    this.count = Math.min(this.count + 1, this.capacity);
    return true;
  }

  /** Visit every preallocated slot (to free them). */
  forEachSlot(fn: (slot: S) => void) {
    this.slots.forEach(fn);
  }

  clear() {
    this.count = 0;
  }

  /** Frames within the last `seconds` (relative to the newest), oldest first. */
  items(): RingItem<S>[] {
    const out: RingItem<S>[] = [];
    if (!this.count) return out;
    const newest = this.times[(this.head - 1 + this.capacity) % this.capacity];
    for (let k = this.count; k >= 1; k--) {
      const i = (this.head - k + this.capacity) % this.capacity;
      if (this.times[i] >= newest - this.seconds - 1e-9) out.push({ t: this.times[i], slot: this.slots[i] });
    }
    return out;
  }

  nearest(t: number): RingItem<S> | null {
    let best: RingItem<S> | null = null;
    for (const it of this.items()) if (!best || Math.abs(it.t - t) < Math.abs(best.t - t)) best = it;
    return best;
  }
}
