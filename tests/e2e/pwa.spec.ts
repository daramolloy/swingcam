// PWA, history, settings and deploy checks on the production build.
import { expect, test } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const DIST = join(import.meta.dirname, '../../dist');
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));

test('dist has index.html, the manifest, the service worker with its precache list, and every file under 24 MiB', () => {
  const files = walk(DIST).map((f) => ({ f: f.slice(DIST.length + 1), size: statSync(f).size })).sort((a, b) => b.size - a.size);
  console.log(`largest: ${files.slice(0, 5).map((x) => `${x.f} ${(x.size / 1048576).toFixed(1)} MiB`).join(', ')}`);
  for (const x of files) expect(x.size, x.f).toBeLessThan(24 * 1024 * 1024);
  const names = files.map((x) => x.f);
  for (const f of ['index.html', 'manifest.webmanifest', 'sw.js', '_headers', 'models/pose_landmarker_lite.task', 'mediapipe/vision_wasm_internal.wasm', 'vendor/opencv.js', 'icons/icon-512.png']) expect(names).toContain(f);
  const sw = readFileSync(join(DIST, 'sw.js'), 'utf8');
  expect(sw).not.toContain('__PRECACHE__');
  expect(sw).toContain('models/pose_landmarker_lite.task');
  expect(sw).toContain('vendor/opencv.js');
  const m = JSON.parse(readFileSync(join(DIST, 'manifest.webmanifest'), 'utf8'));
  expect(m.display).toBe('fullscreen');
  expect(m.icons.length).toBeGreaterThanOrEqual(2);
});

test('works offline after the first load (service worker), and loads nothing cross-origin', async ({ page, context, baseURL }) => {
  test.setTimeout(240_000);
  const foreign: string[] = [];
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith(baseURL!) && !u.startsWith('data:') && !u.startsWith('blob:')) foreign.push(u);
  });
  await page.goto('./');
  await expect(page.locator('link[rel=manifest]')).toHaveAttribute('href', './manifest.webmanifest');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // wait for the precache to finish (install completes before activation)
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).length), { timeout: 120_000 }).toBeGreaterThan(0);
  await expect
    .poll(() => page.evaluate(async () => (await (await caches.open((await caches.keys())[0])).keys()).length), { timeout: 120_000 })
    .toBeGreaterThan(5);
  // the worker claims the page once it has activated
  await page.evaluate(() => (navigator.serviceWorker.controller ? 1 : new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', () => r(1)))));
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('button', { name: /start camera/i })).toBeVisible();
  // the heavy runtime files come from the cache too
  const cached = await page.evaluate(async () => {
    const r = await fetch('./vendor/opencv.js', { method: 'GET' });
    return r.ok;
  });
  expect(cached).toBe(true);
  await context.setOffline(false);
  expect(foreign).toEqual([]);
});

test('settings change units and handedness and persist; history panel shows the dispersion plot', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('./?delegate=cpu');
  await page.getByRole('button', { name: /start camera/i }).click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  await page.getByTestId('settings-button').click();
  await page.getByTestId('settings').getByRole('button', { name: 'Metres' }).click();
  await page.getByTestId('settings').getByRole('button', { name: 'Left-handed' }).click();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('swingcam.settings.v1')!));
  expect(saved.units).toBe('metres');
  expect(saved.handedness).toBe('left');
  // a stored shot shows up in the dispersion plot
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const r = indexedDB.open('swingcam', 1);
        r.onupgradeneeded = () => {
          const s = r.result.createObjectStore('shots', { keyPath: 'id', autoIncrement: true });
          s.createIndex('club', 'club');
          s.createIndex('at', 'at');
        };
        r.onsuccess = () => {
          const t = r.result.transaction('shots', 'readwrite');
          t.objectStore('shots').add({ at: Date.now(), club: '7i', carryM: 140, offlineM: -6, apexM: 25, tempo: 3, clubSpeedMps: 36, ballSpeedMps: 48, lowPointCm: 3, pathDeg: 1, faceDeg: 0, strike: 'pure', speedSource: 'clubhead' });
          t.oncomplete = () => resolve();
          t.onerror = () => reject(t.error);
        };
      }),
  );
  await page.getByTestId('history-button').click();
  await expect(page.getByTestId('history')).toContainText('1 shots');
  await expect(page.getByTestId('dispersion').locator('circle')).toHaveCount(1);
  await expect(page.getByTestId('history')).toContainText('7i');
});
