// PWA install hint and service worker updates, per platform.
//  - Chrome, Edge (desktop and Android), Samsung Internet: the browser fires beforeinstallprompt;
//    the app keeps it and shows an Install button.
//  - iOS / iPadOS (every browser is WebKit): no prompt API; Share > Add to Home Screen.
//  - Android Firefox: menu > Install. Desktop Firefox and desktop Safari before 17: no install
//    (Safari 17+ on macOS: File > Add to Dock).
// Updates: the service worker waits (sw.js skips waiting only on the first install), the app
// shows "Update ready", and only a tap activates the new worker and reloads, so an update never
// reloads the page in the middle of a swing.
import type { UAInfo } from './caps.ts';

export type InstallHint = { kind: 'prompt' | 'manual' | 'installed' | 'none'; text: string };

export function installHint(ua: UAInfo, s: { standalone: boolean; prompt: boolean }): InstallHint {
  if (s.standalone) return { kind: 'installed', text: '' };
  if (s.prompt) return { kind: 'prompt', text: 'Install swingcam as an app' };
  if (ua.os === 'ios') return { kind: 'manual', text: 'To install: tap Share, then Add to Home Screen.' };
  if (ua.os === 'android' && ua.browser === 'firefox') return { kind: 'manual', text: 'To install: open the menu (⋮), then Install.' };
  if (ua.os === 'android') return { kind: 'manual', text: 'To install: open the browser menu, then Add to Home screen.' };
  if (ua.os === 'mac' && ua.browser === 'safari') return { kind: 'manual', text: 'To install: File > Add to Dock (Safari 17 or later).' };
  return { kind: 'none', text: '' };
}

type Worker = EventTarget & { state: string; postMessage(m: unknown): void };
type Reg = EventTarget & { installing: Worker | null; waiting: Worker | null };
type Container = EventTarget & { controller: unknown };

/** Watch a registration for a new worker; onReady when one is installed and waiting. */
export function watchUpdates(reg: Reg, container: Container, onReady: () => void, reload: () => void = () => location.reload()) {
  let asked = false;
  let reported = false;
  const ready = () => {
    if (reported) return;
    reported = true;
    onReady();
  };
  if (reg.waiting && container.controller) ready();
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    if (!w) return;
    w.addEventListener('statechange', () => {
      // installed while another worker controls the page = an update (not the first install)
      if (w.state === 'installed' && container.controller) ready();
    });
  });
  container.addEventListener('controllerchange', () => {
    if (asked) reload();
  });
  return {
    apply() {
      asked = true;
      reg.waiting?.postMessage({ type: 'SKIP_WAITING' });
    },
  };
}

/** Live PWA state (window.__swingcam.pwa once the engine runs; the UI subscribes). */
export const pwaStatus = { sw: 'none' as 'none' | 'registering' | 'active' | 'error', install: '' as InstallHint['kind'] | '', update: false };
type Listener = () => void;
const listeners = new Set<Listener>();
let applyUpdate: (() => void) | null = null;
let installEvent: (Event & { prompt(): Promise<void> }) | null = null;
const changed = () => listeners.forEach((l) => l());

export function onPwaChange(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Register sw.js (production builds) and keep the install prompt for later. Call once at load. */
export function initPwa(prod: boolean) {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e as Event & { prompt(): Promise<void> };
    changed();
  });
  window.addEventListener('appinstalled', () => {
    installEvent = null;
    changed();
  });
  if (!prod || !('serviceWorker' in navigator)) return;
  const register = () => {
    pwaStatus.sw = 'registering';
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        applyUpdate = watchUpdates(reg, navigator.serviceWorker, () => {
          pwaStatus.update = true;
          changed();
        }).apply;
        return navigator.serviceWorker.ready;
      })
      .then(() => {
        pwaStatus.sw = 'active';
        changed();
      })
      .catch((e) => {
        pwaStatus.sw = 'error';
        console.warn('service worker', e);
        changed();
      });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

export const hasInstallPrompt = () => !!installEvent;

export async function promptInstall() {
  const e = installEvent;
  installEvent = null;
  changed();
  await e?.prompt();
}

export function applyPwaUpdate() {
  applyUpdate?.();
}
