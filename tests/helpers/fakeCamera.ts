// A fake camera that works in every Playwright browser (Chromium, WebKit, Firefox): an init
// script replaces navigator.mediaDevices.getUserMedia / enumerateDevices with a canvas
// captureStream that plays PNG frames of the synthetic swing clip (tests/helpers/synth.ts) at
// 30 fps in real time. It offers a front ('user') and a rear ('environment') camera, records
// every constraint the app asks for (window.__fakecam.calls), and can reject the first request
// as overconstrained. Web Speech is stubbed so spoken callouts can be read back
// (window.__fakecam.spoken).
import type { Page } from '@playwright/test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_SWING, renderFakeFrame } from './synth.ts';
import { encodePng } from './png.ts';

const DIR = join(import.meta.dirname, '..', '..', '.cache', 'fakeframes');
/** every STEP-th clip frame is stored (the clip is 30 fps, 6 s) */
const STEP = 2;
const W = 640, H = 360;
export const FAKE_FRAMES = Math.round(DEFAULT_SWING.tEnd * DEFAULT_SWING.fps / STEP);

export function ensureFakeFrames() {
  const last = join(DIR, `${String(FAKE_FRAMES - 1).padStart(3, '0')}.png`);
  if (existsSync(last)) return;
  mkdirSync(DIR, { recursive: true });
  for (let k = 0; k < FAKE_FRAMES; k++) writeFileSync(join(DIR, `${String(k).padStart(3, '0')}.png`), encodePng(renderFakeFrame(k * STEP, W, H).img));
}

export type FakeCamOptions = { overconstrainedOnce?: boolean; noRear?: boolean };

export async function installFakeCamera(page: Page, opts: FakeCamOptions = {}) {
  ensureFakeFrames();
  await page.route('**/__fakecam/*.png', (r) => r.fulfill({ path: join(DIR, r.request().url().split('/').pop()!), contentType: 'image/png' }));
  await page.addInitScript(
    ({ n, step, w, h, overconstrainedOnce, noRear }) => {
      type Cam = { deviceId: string; label: string; facing: 'user' | 'environment' };
      const cams: Cam[] = [{ deviceId: 'fake-front', label: 'Fake front camera', facing: 'user' }];
      if (!noRear) cams.push({ deviceId: 'fake-rear', label: 'Fake back camera', facing: 'environment' });
      const state = { calls: [] as unknown[], drawn: 0, opened: [] as string[], rejected: 0, spoken: [] as string[] };
      (window as unknown as { __fakecam: typeof state }).__fakecam = state;
      const imgs: HTMLImageElement[] = [];
      const load = () => {
        if (imgs.length) return;
        for (let k = 0; k < n; k++) {
          const im = new Image();
          im.src = `${location.origin}/__fakecam/${String(k).padStart(3, '0')}.png`;
          imgs.push(im);
        }
      };
      const want = (c: MediaTrackConstraints): Cam | null => {
        const fm = c.facingMode as ConstrainDOMString | undefined;
        const id = c.deviceId as ConstrainDOMString | undefined;
        const pick = (v: unknown) => (typeof v === 'string' ? v : Array.isArray(v) ? v[0] : (v as { exact?: string; ideal?: string } | undefined)?.exact ?? (v as { ideal?: string } | undefined)?.ideal);
        const exactId = typeof id === 'object' && !Array.isArray(id) ? id.exact : undefined;
        if (exactId) return cams.find((x) => x.deviceId === exactId) ?? null;
        const exactFacing = typeof fm === 'object' && !Array.isArray(fm) ? fm.exact : undefined;
        if (exactFacing) return cams.find((x) => x.facing === exactFacing) ?? null;
        const f = pick(fm);
        return cams.find((x) => x.facing === f) ?? cams[0];
      };
      const gum = async (c: MediaStreamConstraints) => {
        state.calls.push(JSON.parse(JSON.stringify(c)));
        const err = (name: string) => Object.assign(new Error(name), { name });
        if (overconstrainedOnce && state.rejected === 0) {
          state.rejected++;
          throw err('OverconstrainedError');
        }
        const v = c.video === true ? {} : (c.video as MediaTrackConstraints);
        const cam = want(v ?? {});
        if (!cam) throw err('OverconstrainedError');
        load();
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;
        const t0 = performance.now();
        const draw = () => {
          const i = Math.floor(((performance.now() - t0) / 1000) * 30) % (n * step);
          const im = imgs[Math.floor(i / step)];
          if (im.complete && im.naturalWidth) {
            ctx.drawImage(im, 0, 0);
            state.drawn++;
          }
        };
        draw();
        const timer = setInterval(draw, 1000 / 30);
        const stream = canvas.captureStream(30);
        const track = stream.getVideoTracks()[0];
        const orig = track.getSettings.bind(track);
        Object.defineProperty(track, 'label', { value: cam.label });
        track.getSettings = () => ({ ...orig(), width: w, height: h, frameRate: 30, facingMode: cam.facing, deviceId: cam.deviceId });
        const stop = track.stop.bind(track);
        track.stop = () => {
          clearInterval(timer);
          stop();
        };
        state.opened.push(cam.deviceId);
        return stream;
      };
      if (!navigator.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', { value: {}, configurable: true });
      const md = navigator.mediaDevices as MediaDevices;
      Object.defineProperty(md, 'getUserMedia', { value: gum, configurable: true });
      Object.defineProperty(md, 'enumerateDevices', {
        value: async () => cams.map((x) => ({ kind: 'videoinput', deviceId: x.deviceId, label: x.label, groupId: 'fake', toJSON() { return this; } })),
        configurable: true,
      });
      // Web Speech: record instead of speaking
      class Utt {
        text: string;
        rate = 1;
        volume = 1;
        constructor(t: string) {
          this.text = t;
        }
      }
      Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utt, configurable: true });
      Object.defineProperty(window, 'speechSynthesis', {
        value: { speak: (u: Utt) => state.spoken.push(u.text), cancel() {}, speaking: false, getVoices: () => [] },
        configurable: true,
      });
    },
    { n: FAKE_FRAMES, step: STEP, w: W, h: H, overconstrainedOnce: !!opts.overconstrainedOnce, noRear: !!opts.noRear },
  );
}
