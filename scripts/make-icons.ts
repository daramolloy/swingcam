// Draw the app icons (a ball on a green mat with a swing arc) into public/icons/*.png.
// Run: node scripts/make-icons.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodePng } from '../tests/helpers/png.ts';
import { fillCircle, fillPoly, line, makeImage } from '../tests/helpers/synth.ts';

function icon(size: number, maskable: boolean) {
  const img = makeImage(size, size, [11, 15, 12]);
  const s = size / 512;
  const pad = maskable ? 0 : 0;
  void pad;
  // mat
  fillPoly(img, [{ x: 96 * s, y: 330 * s }, { x: 416 * s, y: 330 * s }, { x: 456 * s, y: 420 * s }, { x: 56 * s, y: 420 * s }], [46, 128, 58]);
  // brushed divot
  fillPoly(img, [{ x: 260 * s, y: 362 * s }, { x: 340 * s, y: 356 * s }, { x: 344 * s, y: 380 * s }, { x: 262 * s, y: 386 * s }], [226, 232, 224]);
  // arc
  for (let a = -2.4; a < -0.2; a += 0.02) {
    const p = { x: 256 * s + 190 * s * Math.cos(a), y: 330 * s + 230 * s * Math.sin(a) };
    const q = { x: 256 * s + 190 * s * Math.cos(a + 0.02), y: 330 * s + 230 * s * Math.sin(a + 0.02) };
    line(img, p, q, 14 * s, [253, 224, 71]);
  }
  fillCircle(img, { x: 256 * s, y: 330 * s }, 34 * s, [255, 255, 255]);
  return encodePng(img);
}

const out = join(import.meta.dirname, '..', 'public', 'icons');
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'icon-192.png'), icon(192, false));
writeFileSync(join(out, 'icon-512.png'), icon(512, false));
writeFileSync(join(out, 'icon-maskable-512.png'), icon(512, true));
writeFileSync(join(out, 'apple-touch-icon.png'), icon(180, false));
console.log('icons written to public/icons');
