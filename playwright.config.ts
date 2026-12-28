import { defineConfig, devices, type PlaywrightTestProject } from '@playwright/test';
import { firefox, webkit } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

// Headless browsers against the production build (vite preview, plain HTTP on 127.0.0.1,
// which is a secure context, so getUserMedia works).
//  - chromium: every spec. The webcam is the synthetic clip from scripts/make-fake-camera.ts
//    (made by the global setup), played by Chromium's fake capture device.
//  - webkit and firefox (only where installed: `npx playwright install webkit firefox`): the
//    device spec, with a canvas fake camera injected by the test (tests/helpers/fakeCamera.ts),
//    because their Playwright builds have no fake capture file.
// On a host without WebKit's system libraries and without sudo, scripts/webkit-libs.sh extracts
// them into .cache/webkit-libs and writes a launcher that this config then uses.
// Silent: Chromium runs with --mute-audio, Firefox with media.volume_scale 0, and WebKit (no such
// switch) through the page fixture in tests/helpers/muted.ts. Keep it so: the chime and spoken
// callouts otherwise play through the host's speakers.
const fakecam = join(import.meta.dirname, '.cache', 'fakecam.y4m');
const PORT = 5261;
const DEVICES_SPEC = /v2-(devices|ios-camera|pose-watchdog)\.spec\.ts/;

const installed = (exe: () => string) => {
  try {
    return existsSync(exe());
  } catch {
    return false;
  }
};

const projects: PlaywrightTestProject[] = [
  {
    name: 'chromium',
    use: {
      browserName: 'chromium',
      permissions: ['camera'],
      launchOptions: {
        args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${fakecam}`, '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
      },
    },
  },
];

const webkitLauncher = join(import.meta.dirname, '.cache', 'webkit-libs', 'run.sh');
if (installed(() => webkit.executablePath())) {
  const local = existsSync(webkitLauncher);
  if (local) process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
  projects.push({ name: 'webkit', testMatch: DEVICES_SPEC, use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 800 }, launchOptions: local ? { executablePath: webkitLauncher } : {} } });
}
if (installed(() => firefox.executablePath())) {
  projects.push({ name: 'firefox', testMatch: DEVICES_SPEC, use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 800 }, launchOptions: { firefoxUserPrefs: { 'media.volume_scale': '0.0' } } } });
}

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  timeout: 180_000,
  expect: { timeout: 60_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}/`,
    headless: true,
    viewport: { width: 1280, height: 800 },
  },
  projects,
  webServer: {
    command: `PREVIEW=1 npx vite preview --port ${PORT} --strictPort --host 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
