// Spoken callouts (Web Speech) for the rear camera mode, and the PWA install hint / update flow.
import { describe, expect, it, vi } from 'vitest';
import { Speaker, shotCallout } from '../../src/device/speech.ts';
import { installHint, watchUpdates } from '../../src/device/pwa.ts';
import { parseUA } from '../../src/device/caps.ts';

describe('shotCallout', () => {
  it('says carry, direction and tempo in the chosen units', () => {
    expect(shotCallout({ carryM: 137.16, offlineM: -3.2, tempo: 3.04 }, 'yards')).toBe('150 yards, 3 left. Tempo 3.0 to 1.');
    expect(shotCallout({ carryM: 120.4, offlineM: 0.2, tempo: 2.5 }, 'metres')).toBe('120 metres, on line. Tempo 2.5 to 1.');
    expect(shotCallout({ carryM: 50, offlineM: 7, tempo: 3 }, 'metres')).toBe('50 metres, 7 right. Tempo 3.0 to 1.');
  });
});

describe('Speaker', () => {
  const fake = () => {
    const spoken: string[] = [];
    const synth = { speak: vi.fn((u: { text: string }) => spoken.push(u.text)), cancel: vi.fn(), speaking: false };
    return { synth, spoken };
  };
  const Utt = class { text: string; rate = 1; volume = 1; constructor(t: string) { this.text = t; } };

  it('unlocks with a silent utterance inside the tap (iOS), then speaks and interrupts the previous line', () => {
    const { synth, spoken } = fake();
    const s = new Speaker(synth as never, Utt as never);
    s.unlock();
    expect(spoken).toEqual(['']);
    s.say('Address');
    s.say('150 yards', true);
    expect(spoken).toEqual(['', 'Address', '150 yards']);
    expect(synth.cancel).toHaveBeenCalledTimes(1);
  });

  it('is a no-op without Web Speech or when disabled', () => {
    expect(() => new Speaker(null, null).say('x')).not.toThrow();
    const { synth, spoken } = fake();
    const s = new Speaker(synth as never, Utt as never);
    s.enabled = false;
    s.say('x');
    expect(spoken).toEqual([]);
  });
});

describe('installHint', () => {
  const ua = (u: string, t = 0) => parseUA(u, t);
  it('offers the install prompt where the browser fires beforeinstallprompt', () => {
    expect(installHint(ua('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', 5), { standalone: false, prompt: true }).kind).toBe('prompt');
  });
  it('tells iOS users to use Share, Add to Home Screen', () => {
    const h = installHint(ua('Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1', 5), { standalone: false, prompt: false });
    expect(h.kind).toBe('manual');
    expect(h.text).toMatch(/Share.*Add to Home Screen/);
  });
  it('is silent when already installed, and explains desktop Firefox has no install', () => {
    expect(installHint(ua('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'), { standalone: true, prompt: false }).kind).toBe('installed');
    expect(installHint(ua('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'), { standalone: false, prompt: false }).kind).toBe('none');
  });
});

describe('watchUpdates', () => {
  class W extends EventTarget {
    state = 'installing';
    posted: unknown[] = [];
    postMessage(m: unknown) { this.posted.push(m); }
    set(s: string) { this.state = s; this.dispatchEvent(new Event('statechange')); }
  }
  class Reg extends EventTarget {
    installing: W | null = null;
    waiting: W | null = null;
    active: W | null = new W();
  }

  it('reports an update only when a new worker is installed while one already controls the page, and applies it on request', () => {
    const reg = new Reg();
    const container = new EventTarget() as EventTarget & { controller: unknown };
    container.controller = reg.active;
    const reload = vi.fn();
    const onReady = vi.fn();
    const u = watchUpdates(reg as never, container as never, onReady, reload);
    const w = new W();
    reg.installing = w;
    reg.dispatchEvent(new Event('updatefound'));
    w.set('installed');
    reg.waiting = w;
    expect(onReady).toHaveBeenCalledTimes(1);
    u.apply();
    expect(w.posted).toEqual([{ type: 'SKIP_WAITING' }]);
    container.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('first install (no controller) is not an update, and a controller change it did not ask for does not reload', () => {
    const reg = new Reg();
    const container = new EventTarget() as EventTarget & { controller: unknown };
    container.controller = null;
    const reload = vi.fn();
    const onReady = vi.fn();
    watchUpdates(reg as never, container as never, onReady, reload);
    const w = new W();
    reg.installing = w;
    reg.dispatchEvent(new Event('updatefound'));
    w.set('installed');
    expect(onReady).not.toHaveBeenCalled();
    container.dispatchEvent(new Event('controllerchange'));
    expect(reload).not.toHaveBeenCalled();
  });

  it('a worker already waiting at page load is reported straight away', () => {
    const reg = new Reg();
    reg.waiting = new W();
    const container = new EventTarget() as EventTarget & { controller: unknown };
    container.controller = reg.active;
    const onReady = vi.fn();
    watchUpdates(reg as never, container as never, onReady, vi.fn());
    expect(onReady).toHaveBeenCalledTimes(1);
  });
});
