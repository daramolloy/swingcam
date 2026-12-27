// Service worker update flow: check on load and on return to the page, reload once when a new
// worker takes over, never loop.
import { describe, expect, it } from 'vitest';
import { startUpdates, type UpdateEnv } from '../../src/pwa/update.ts';

function fakeEnv(opts: { controlled: boolean; reloadedAt?: number; now?: number }) {
  const listeners: Record<string, (() => void)[]> = {};
  const docListeners: Record<string, (() => void)[]> = {};
  const store = new Map<string, string>();
  if (opts.reloadedAt !== undefined) store.set('swingcam.updateReload', String(opts.reloadedAt));
  let updates = 0, reloads = 0, visible = true;
  const statuses: string[] = [];
  const env: UpdateEnv = {
    sw: {
      controller: opts.controlled ? {} : null,
      register: async () => ({ update: async () => { updates++; } }),
      addEventListener: (t, f) => (listeners[t] ??= []).push(f),
    },
    onVisible: (f) => (docListeners.visible ??= []).push(f),
    isVisible: () => visible,
    reload: () => { reloads++; },
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) },
    now: () => opts.now ?? 100_000,
    onStatus: (s) => statuses.push(s),
  };
  return {
    env,
    fire: (t: string) => listeners[t]?.forEach((f) => f()),
    show: () => { visible = true; docListeners.visible?.forEach((f) => f()); },
    get updates() { return updates; },
    get reloads() { return reloads; },
    statuses,
    store,
  };
}

describe('startUpdates', () => {
  it('checks for an update on load and every time the page becomes visible', async () => {
    const f = fakeEnv({ controlled: true });
    await startUpdates(f.env);
    expect(f.updates).toBe(1);
    f.show();
    f.show();
    await Promise.resolve();
    expect(f.updates).toBe(3);
  });

  it('reloads once when a new service worker takes control of a page an old one served', async () => {
    const f = fakeEnv({ controlled: true });
    await startUpdates(f.env);
    f.fire('controllerchange');
    expect(f.statuses).toContain('new version, reloading');
    expect(f.reloads).toBe(1);
    expect(f.store.get('swingcam.updateReload')).toBe('100000');
  });

  it('does not reload on the very first install (no old worker served the page)', async () => {
    const f = fakeEnv({ controlled: false });
    await startUpdates(f.env);
    f.fire('controllerchange');
    expect(f.reloads).toBe(0);
  });

  it('never reloads twice in a row: a second change within 30 s asks the user instead', async () => {
    const f = fakeEnv({ controlled: true, reloadedAt: 90_000, now: 100_000 });
    await startUpdates(f.env);
    f.fire('controllerchange');
    expect(f.reloads).toBe(0);
    expect(f.statuses).toContain('new version, reload');
  });

  it('only reloads once even if the event fires twice', async () => {
    const f = fakeEnv({ controlled: true });
    await startUpdates(f.env);
    f.fire('controllerchange');
    f.fire('controllerchange');
    expect(f.reloads).toBe(1);
  });
});
