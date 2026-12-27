// Make the bundled demo clip (public/demo/swing.webm and swing.mp4) from the synthetic fake camera
// (scripts/make-fake-camera.ts, a rendered golfer and mat). Lossy and small, so it can ship in the
// app: VP9 for Chromium and Firefox, H.264 for Safari. Needs ffmpeg. Run: node scripts/make-demo-clip.mjs
// (A real clip of the user replaces this only after he approves it.)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const y4m = join(root, '.cache', 'fakecam.y4m');
if (!existsSync(y4m)) execFileSync(process.execPath, [join(root, 'scripts', 'make-fake-camera.ts')], { stdio: 'inherit' });
const out = join(root, 'public', 'demo');
mkdirSync(out, { recursive: true });
const ff = (...a) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', y4m, ...a], { stdio: 'inherit' });
ff('-c:v', 'libvpx-vp9', '-crf', '42', '-b:v', '0', '-g', '30', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', join(out, 'swing.webm'));
ff('-c:v', 'libx264', '-crf', '30', '-g', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(out, 'swing.mp4'));
for (const f of ['swing.webm', 'swing.mp4']) console.log(`demo clip: public/demo/${f} ${(statSync(join(out, f)).size / 1024).toFixed(0)} KiB`);
