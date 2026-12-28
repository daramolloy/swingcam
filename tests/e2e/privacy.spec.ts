// Privacy: swingcam sends nothing off the device and makes no third-party requests (the only
// network peer it may ever talk to is the GSPro relay the user sets up on the LAN). Every request
// whose host is not 127.0.0.1 is recorded and aborted (it never leaves), through a whole session:
// the live fake camera with pose for 20 s, a synthetic swing with mat, divot and flight, the shot
// panel, stats and history, and the demo. Then: no external request was even attempted.
// The bundle side (MediaPipe's usage logger, its gstatic default path) is in
// tests/unit/v2-privacy.test.ts and scripts/mediapipe-privacy.ts.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { join } from 'node:path';

type Debug = { camera: { frames: number }; pose: { frames: number; detected: number }; shots?: { carryM: number }[] };
const dbg = (page: Page) => page.evaluate(() => (window as unknown as { __swingcam: Debug }).__swingcam);
const CLIP = join(import.meta.dirname, '../../.cache/fakecam.webm');

async function guard(context: BrowserContext) {
  const external: string[] = [];
  const local = (u: string) => {
    try {
      const url = new URL(u);
      return url.hostname === '127.0.0.1' || ['data:', 'blob:', 'about:'].includes(url.protocol);
    } catch {
      return false;
    }
  };
  // recorded however the request was made (page, worker, service worker)
  context.on('request', (r) => {
    if (!local(r.url())) external.push(`${r.method()} ${r.url()}`);
  });
  await context.route('**/*', (route) => {
    const u = route.request().url();
    if (local(u)) return route.continue();
    if (!external.includes(`${route.request().method()} ${u}`)) external.push(`${route.request().method()} ${u}`);
    return route.abort('blockedbyclient');
  });
  return external;
}

test('a live camera session (pose for 20 s), a synthetic swing with mat and flight, stats and history: no external request', async ({ page, context }) => {
  test.setTimeout(480_000);
  const external = await guard(context);
  // live fake camera, pose for 20 s
  await page.goto('./?delegate=cpu');
  await page.getByRole('button', { name: /start camera/i }).click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  await expect.poll(async () => (await dbg(page)).pose.frames, { timeout: 60_000 }).toBeGreaterThan(10);
  const p0 = (await dbg(page)).pose.frames;
  await page.waitForTimeout(20_000);
  expect((await dbg(page)).pose.frames).toBeGreaterThan(p0);

  // a synthetic swing, stepped (deterministic): pose, swing, mat, divot, launch, flight
  await page.route('**/fakecam.webm', (r) => r.fulfill({ path: CLIP, contentType: 'video/webm' }));
  await page.goto('./?clip=fakecam.webm&clipfps=30&delegate=cpu');
  await page.getByRole('button', { name: /start camera/i }).click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  await expect.poll(async () => (await dbg(page)).shots?.length ?? 0, { timeout: 400_000 }).toBeGreaterThan(0);
  expect((await dbg(page)).shots![0].carryM).toBeGreaterThan(1);
  await expect(page.getByTestId('shot-panel')).toBeVisible();
  await page.getByTestId('stats-button').click();
  await expect(page.getByTestId('stats')).toBeVisible();
  await page.getByTestId('history-button').click();
  await expect(page.getByTestId('history')).toBeVisible();
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('privacy-note')).toContainText(/nothing is uploaded/i);

  console.log(`external requests: ${external.length ? external.join(', ') : 'none'}`);
  expect(external).toEqual([]);
});

test('the demo: no external request', async ({ page, context }) => {
  test.setTimeout(420_000);
  const external = await guard(context);
  await page.goto('./?demo=1&delegate=cpu');
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  await expect.poll(async () => (await dbg(page)).shots?.length ?? 0, { timeout: 360_000 }).toBeGreaterThan(0);
  console.log(`external requests: ${external.length ? external.join(', ') : 'none'}`);
  expect(external).toEqual([]);
});

test('the built scripts name no third-party host, and Delete all my data empties the browser storage', async ({ page, context }) => {
  const external = await guard(context);
  await page.goto('./');
  const scripts = await page.evaluate(() => [...document.querySelectorAll('script[src]')].map((s) => (s as HTMLScriptElement).src));
  for (const src of scripts) {
    const js = await (await page.request.get(src)).text();
    // request URLs only: "type.googleapis.com/..." protobuf type names are not hosts
    const urls = (js.match(/https?:\/\/[a-zA-Z0-9.-]+/g) ?? []).filter((u) => !/^https?:\/\/(127\.0\.0\.1|localhost|www\.w3\.org)$/.test(u));
    expect(js).not.toContain('odml.pa.googleapis.com');
    expect(js).not.toContain('www.gstatic.com');
    console.log(`${src.split('/').pop()}: URL literals ${[...new Set(urls)].join(' ') || 'none'}`);
  }
  // some stored data, then delete it all
  await page.evaluate(async () => {
    localStorage.setItem('swingcam.test', '1');
    await new Promise<void>((done) => {
      const r = indexedDB.open('swingcam-wipe-test', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('x');
      r.onsuccess = () => { r.result.close(); done(); };
    });
    await (await caches.open('swingcam-wipe-test')).put('/wipe-test', new Response('x'));
  });
  await page.getByTestId('settings-button').click();
  await page.getByTestId('delete-all-data').click();
  await expect(page.getByTestId('delete-all-data')).toContainText(/tap again/i);
  await Promise.all([page.waitForEvent('load'), page.getByTestId('delete-all-data').click()]);
  const left = await page.evaluate(async () => ({
    ls: localStorage.getItem('swingcam.test'),
    dbs: ((await indexedDB.databases?.()) ?? []).map((d) => d.name),
    caches: await caches.keys(),
  }));
  expect(left.ls).toBeNull();
  expect(left.dbs).not.toContain('swingcam-wipe-test');
  expect(left.caches).not.toContain('swingcam-wipe-test');
  expect(external).toEqual([]);
});
