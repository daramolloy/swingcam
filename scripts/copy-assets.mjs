// Copy the runtime files the app loads at run time from node_modules into public/,
// so every asset is same-origin and cached by the service worker (no CDN).
//   public/mediapipe/vision_wasm_internal.{js,wasm}  (@mediapipe/tasks-vision, Apache-2.0)
//   public/vendor/opencv.js                         (@techstark/opencv-js, Apache-2.0)
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = join(import.meta.dirname, '..');
const files = [
  ['node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js', 'public/mediapipe/vision_wasm_internal.js'],
  ['node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm', 'public/mediapipe/vision_wasm_internal.wasm'],
  ['node_modules/@techstark/opencv-js/dist/opencv.js', 'public/vendor/opencv.js'],
];
for (const [from, to] of files) {
  const src = join(root, from);
  const dst = join(root, to);
  if (!existsSync(src)) {
    console.warn(`copy-assets: missing ${from} (run npm install)`);
    continue;
  }
  if (existsSync(dst) && statSync(dst).size === statSync(src).size && statSync(dst).mtimeMs >= statSync(src).mtimeMs) continue;
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
}
