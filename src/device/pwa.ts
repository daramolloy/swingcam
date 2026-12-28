// PWA install hint and service worker updates, per platform.
//  - Chrome, Edge (desktop and Android), Samsung Internet: the browser fires beforeinstallprompt;
//    the app keeps it and shows an Install button.
//  - iOS / iPadOS (every browser is WebKit): no prompt API; Share > Add to Home Screen.
//  - Android Firefox: menu > Install. Desktop Firefox and desktop Safari before 17: no install
//    (Safari 17+ on macOS: File > Add to Dock).
// Registration and updates are src/pwa/update.ts; this side only reports when a worker is active.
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

/** Live PWA state (window.__swingcam.pwa once the engine runs; the UI subscribes). */
export const pwaStatus = { sw: 'none' as 'none' | 'active' };
type Listener = () => void;
const listeners = new Set<Listener>();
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
  void navigator.serviceWorker.ready.then(() => {
    pwaStatus.sw = 'active';
    changed();
  });
}

export const hasInstallPrompt = () => !!installEvent;

export async function promptInstall() {
  const e = installEvent;
  installEvent = null;
  changed();
  await e?.prompt();
}
