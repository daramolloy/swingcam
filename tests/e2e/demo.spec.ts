// Demo mode (bundled synthetic clip, no camera) and the GSPro bridge end to end:
// app (served by relay/swingcam_relay.py) -> WebSocket -> relay -> fake GSPro Connect TCP server.
import { expect, test, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:net';
import { join } from 'node:path';

type Dbg = { shots?: { carryM: number; clubSpeedMps: number; launch: { ballSpeedMps: number } }[] };
const dbg = (page: Page) => page.evaluate(() => (window as unknown as { __swingcam: Dbg }).__swingcam);
const ROOT = join(import.meta.dirname, '..', '..');
// this ticket's own ports (5250 dev/preview, 5251 Playwright webServer)
const RELAY_PORT = 5252;
const GSPRO_PORT = 5253;

test('without a camera the start screen offers the demo, and the demo runs the pipeline on the bundled clip', async ({ page }) => {
  test.setTimeout(420_000);
  await page.addInitScript(() => Object.defineProperty(navigator, 'mediaDevices', { value: undefined }));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('./?delegate=cpu');
  await expect(page.getByTestId('no-camera')).toBeVisible();
  await expect(page.getByRole('button', { name: /start camera/i })).toHaveCount(0);
  await page.getByTestId('demo-button').click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  await expect(page.getByTestId('demo-banner')).toContainText(/synthetic/i);
  await expect.poll(async () => (await dbg(page)).shots?.length ?? 0, { timeout: 360_000 }).toBeGreaterThan(0);
  const s = (await dbg(page)).shots![0];
  console.log(`demo shot: carry ${s.carryM.toFixed(1)} m, ball ${s.launch.ballSpeedMps.toFixed(1)} m/s`);
  // the rendered golfer swings slowly: true clubhead speed 7.9 m/s (see app.spec.ts)
  expect(Math.abs(s.clubSpeedMps - 7.9) / 7.9).toBeLessThan(0.3);
  expect(s.carryM).toBeGreaterThan(1);
  await expect(page.getByTestId('metrics')).toBeVisible();
  await page.screenshot({ path: join(ROOT, 'test-results', 'demo-shot.png') });
  // demo shots stay out of the visitor's history
  await page.getByTestId('history-button').click();
  await expect(page.getByTestId('history')).toContainText('0 shots');
  expect(errors).toEqual([]);
});

let relay: ChildProcess | null = null;
let gspro: Server | null = null;
const received: Record<string, unknown>[] = [];

test.afterAll(async () => {
  relay?.kill();
  await new Promise<void>((r) => (gspro ? gspro.close(() => r()) : r()));
});

test('served by the relay, demo shots reach a fake GSPro as Open Connect v1', async ({ page }) => {
  test.setTimeout(420_000);
  // fake GSPro Connect: collect JSON objects, reply Code 200 to shots
  gspro = createServer((sock) => {
    let buf = '';
    sock.on('data', (d) => {
      buf += d.toString();
      // the relay writes one compact JSON object per message; split on object boundaries
      for (;;) {
        let depth = 0, end = -1, inStr = false;
        for (let i = 0; i < buf.length; i++) {
          const c = buf[i];
          if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
          if (c === '"') inStr = true;
          else if (c === '{') depth++;
          else if (c === '}' && --depth === 0) { end = i; break; }
        }
        if (end < 0) break;
        const m = JSON.parse(buf.slice(0, end + 1));
        buf = buf.slice(end + 1);
        received.push(m);
        if (!m.ShotDataOptions.IsHeartBeat) sock.write(JSON.stringify({ Code: 200, Message: 'Shot received successfully' }));
      }
    });
    sock.on('error', () => {});
  });
  await new Promise<void>((r) => gspro!.listen(GSPRO_PORT, '127.0.0.1', () => r()));
  relay = spawn('python3', [join(ROOT, 'relay', 'swingcam_relay.py'), '--app', join(ROOT, 'dist'), '--host', '127.0.0.1', '--port', String(RELAY_PORT), '--gspro-port', String(GSPRO_PORT), '--no-tls', '--heartbeat', '0.5'], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((resolve, reject) => {
    relay!.stdout!.on('data', (d) => { if (String(d).includes('READY')) resolve(); });
    relay!.on('exit', (c) => reject(new Error(`relay exited ${c}`)));
  });
  await expect.poll(() => received.filter((m) => (m.ShotDataOptions as { IsHeartBeat: boolean }).IsHeartBeat).length, { timeout: 15_000 }).toBeGreaterThan(0);

  await page.addInitScript(() => Object.defineProperty(navigator, 'mediaDevices', { value: undefined }));
  await page.goto(`http://127.0.0.1:${RELAY_PORT}/?demo=1&delegate=cpu`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  await page.getByTestId('gspro-button').click();
  await expect(page.getByTestId('gspro-status')).toContainText('Relay: connected', { timeout: 15_000 });
  await expect(page.getByTestId('gspro-status')).toContainText('GSPro: connected');
  await page.screenshot({ path: join(ROOT, 'test-results', 'gspro-setup.png') });
  const isShot = (m: Record<string, unknown>) => !(m.ShotDataOptions as { IsHeartBeat: boolean }).IsHeartBeat;
  await expect.poll(() => received.filter(isShot).length, { timeout: 360_000 }).toBeGreaterThan(0);
  const shot = received.find(isShot)! as { APIversion: string; Units: string; BallData: Record<string, number>; ClubData: Record<string, number>; ShotNumber: number };
  console.log('GSPro received', JSON.stringify(shot));
  expect(shot.APIversion).toBe('1');
  expect(shot.Units).toBe('Yards');
  expect(shot.ShotNumber).toBe(1);
  for (const k of ['Speed', 'VLA', 'HLA', 'TotalSpin', 'SpinAxis', 'BackSpin', 'SideSpin']) expect(Number.isFinite(shot.BallData[k]), k).toBe(true);
  // mph; the rendered golfer swings at 7.9 m/s (17.7 mph) true clubhead speed
  expect(Math.abs(shot.ClubData.Speed - 17.7) / 17.7).toBeLessThan(0.3);
  expect(shot.BallData.Speed).toBeGreaterThan(shot.ClubData.Speed);
  const app = (await dbg(page)).shots![0];
  expect(shot.BallData.Speed).toBeCloseTo(app.launch.ballSpeedMps / 0.44704, 1);
  expect(shot.ClubData.Speed).toBeCloseTo(app.clubSpeedMps / 0.44704, 1);
  // the app showed the shot was forwarded
  await page.getByTestId('gspro-button').click(); // the shot panel took the side slot
  await expect(page.getByTestId('gspro-status')).toContainText('Last shot sent: #1');
  // the address before the swing set the ready flags
  expect(received.some((m) => (m.ShotDataOptions as { LaunchMonitorBallDetected: boolean }).LaunchMonitorBallDetected && !isShot(m))).toBe(true);
});
