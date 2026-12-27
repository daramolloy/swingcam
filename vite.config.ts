/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// After the build, write the precache list into dist/sw.js so the service worker
// can cache every file (app shell, model, wasm, OpenCV) for offline use.
function precacheList(): Plugin {
  return {
    name: 'swingcam-precache',
    apply: 'build',
    closeBundle() {
      const dist = join(import.meta.dirname, 'dist');
      const walk = (d: string): string[] =>
        readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
      const files = walk(dist)
        .map((f) => relative(dist, f).split('\\').join('/'))
        .filter((f) => f !== 'sw.js' && f !== '_headers' && !f.endsWith('.map'))
        .sort();
      const swPath = join(dist, 'sw.js');
      if (!existsSync(swPath)) return;
      const version = Date.now().toString(36);
      const sw = readFileSync(swPath, 'utf8')
        .replace('__PRECACHE__', JSON.stringify(['./', ...files]))
        .replace('__VERSION__', version);
      writeFileSync(swPath, sw);
    },
  };
}

// Relative base: the app works from any path (golf.daramolloy.dev/ or a sub-path).
// `vite` (dev) serves HTTPS on the LAN with a self-signed certificate so the iPad
// can open the camera; `vite preview` (tests) stays plain HTTP on 127.0.0.1 (a secure context).
export default defineConfig(({ command }) => ({
  base: './',
  plugins: [react(), tailwindcss(), ...(command === 'serve' && !process.env.PREVIEW ? [basicSsl()] : []), precacheList()],
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  server: { host: '0.0.0.0', port: 5240, strictPort: true },
  test: { include: ['tests/unit/**/*.test.ts'], testTimeout: 30_000 },
}));
