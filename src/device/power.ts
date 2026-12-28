// Screen Wake Lock while a session is live (the golfer is not touching the screen; without it the
// device dims and locks between swings). Released by the browser when the page is hidden, so it
// is re-acquired on visibilitychange. Missing API (Firefox, iOS before 16.4) is a no-op.
type Sentinel = EventTarget & { release(): Promise<void> };

export class ScreenWake {
  state: 'none' | 'on' | 'released' | 'unsupported' | 'denied' = 'none';
  private sentinel: Sentinel | null = null;

  async acquire() {
    const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<Sentinel> } }).wakeLock;
    if (!wl) {
      this.state = 'unsupported';
      return;
    }
    try {
      this.sentinel = await wl.request('screen');
      this.state = 'on';
      this.sentinel.addEventListener('release', () => (this.state = 'released'));
    } catch {
      this.state = 'denied';
    }
  }

  release() {
    void this.sentinel?.release().catch(() => {});
    this.sentinel = null;
  }
}
