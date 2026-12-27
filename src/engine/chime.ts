// Address chime (Web Audio): two soft notes when the golfer is set over the ball.
// iOS only lets audio start after a tap, so unlock() runs on the Start button.
let ctx: AudioContext | null = null;

export function unlockAudio() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    ctx = null;
  }
}

export function chime() {
  if (!ctx) return;
  const t = ctx.currentTime;
  for (const [f, dt] of [[880, 0], [1320, 0.09]] as const) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0, t + dt);
    g.gain.linearRampToValueAtTime(0.18, t + dt + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, t + dt + 0.35);
    o.connect(g).connect(ctx.destination);
    o.start(t + dt);
    o.stop(t + dt + 0.4);
  }
}
