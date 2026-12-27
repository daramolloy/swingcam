// Service worker registration and updates. The worker itself calls skipWaiting() on install and
// clients.claim() on activate, so a new build takes over as soon as it is cached. This side:
//  - checks for a new sw.js on every load and every time the page becomes visible again;
//  - when a new worker takes control of a page that an older one served, says
//    'new version, reloading' and reloads once (a stamp in sessionStorage stops reload loops;
//    a second change within 30 s only says 'new version, reload' and waits for the user).
// Everything it touches is passed in, so the flow is unit tested without a browser.

export type RegLike = { update(): Promise<unknown> };
export type UpdateEnv = {
  sw: {
    controller: unknown;
    register(url: string): Promise<RegLike>;
    addEventListener(type: 'controllerchange', f: () => void): void;
  };
  onVisible(f: () => void): void;
  isVisible(): boolean;
  reload(): void;
  storage: { getItem(k: string): string | null; setItem(k: string, v: string): void };
  now(): number;
  onStatus(s: UpdateStatus): void;
};

export type UpdateStatus = 'checking' | 'up to date' | 'new version, reloading' | 'new version, reload' | 'offline';

const KEY = 'swingcam.updateReload';
const LOOP_MS = 30_000;

export async function startUpdates(env: UpdateEnv, url = './sw.js'): Promise<RegLike | null> {
  // a page served by an older worker has a controller; the very first install has none
  const servedByOld = !!env.sw.controller;
  let done = false;
  env.sw.addEventListener('controllerchange', () => {
    if (!servedByOld || done) return;
    done = true;
    const last = Number(env.storage.getItem(KEY) ?? 0);
    if (last && env.now() - last < LOOP_MS) {
      env.onStatus('new version, reload');
      return;
    }
    env.storage.setItem(KEY, String(env.now()));
    env.onStatus('new version, reloading');
    env.reload();
  });
  let reg: RegLike;
  try {
    reg = await env.sw.register(url);
  } catch {
    env.onStatus('offline');
    return null;
  }
  const check = () => {
    env.onStatus('checking');
    reg.update().then(
      () => !done && env.onStatus('up to date'),
      () => !done && env.onStatus('offline'),
    );
  };
  check();
  env.onVisible(() => env.isVisible() && check());
  return reg;
}

/** The browser wiring for startUpdates. */
export function browserUpdateEnv(onStatus: (s: UpdateStatus) => void): UpdateEnv | null {
  if (!('serviceWorker' in navigator)) return null;
  const sw = navigator.serviceWorker;
  return {
    sw: {
      get controller() {
        return sw.controller;
      },
      register: (u) => sw.register(u, { updateViaCache: 'none' }),
      addEventListener: (t, f) => sw.addEventListener(t, f),
    },
    onVisible: (f) => document.addEventListener('visibilitychange', f),
    isVisible: () => document.visibilityState === 'visible',
    reload: () => location.reload(),
    storage: sessionStorage,
    now: () => Date.now(),
    onStatus,
  };
}
