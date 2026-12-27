import { defineConfig } from '@playwright/test';
import { join } from 'node:path';

// Headless Chromium against the production build (vite preview, plain HTTP on 127.0.0.1,
// which is a secure context, so getUserMedia works). The webcam is the synthetic clip from
// scripts/make-fake-camera.ts (made by the global setup), played by Chromium's fake capture device.
const fakecam = join(import.meta.dirname, '.cache', 'fakecam.y4m');

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  timeout: 180_000,
  expect: { timeout: 60_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5221/',
    browserName: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 800 },
    permissions: ['camera'],
    launchOptions: {
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${fakecam}`, '--autoplay-policy=no-user-gesture-required'],
    },
  },
  webServer: {
    command: 'PREVIEW=1 npx vite preview --port 5221 --strictPort --host 127.0.0.1',
    url: 'http://127.0.0.1:5221/',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
