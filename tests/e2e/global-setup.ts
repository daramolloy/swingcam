import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Make the synthetic fake-camera clip (and its WebM copy) if missing or older than the generator.
export default function globalSetup() {
  const root = join(import.meta.dirname, '..', '..');
  const clip = join(root, '.cache', 'fakecam.y4m');
  const sources = ['scripts/make-fake-camera.ts', 'tests/helpers/synth.ts'].map((f) => statSync(join(root, f)).mtimeMs);
  if (!existsSync(clip) || statSync(clip).mtimeMs < Math.max(...sources)) {
    execFileSync(process.execPath, [join(root, 'scripts', 'make-fake-camera.ts')], { stdio: 'inherit' });
  }
  // the same clip as a lossless VP9 file for the stepped (deterministic) tests; needs ffmpeg
  const webm = join(root, '.cache', 'fakecam.webm');
  if (!existsSync(webm) || statSync(webm).mtimeMs < statSync(clip).mtimeMs) {
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', clip, '-c:v', 'libvpx-vp9', '-lossless', '1', '-row-mt', '1', '-deadline', 'realtime', '-cpu-used', '8', '-g', '1', webm], { stdio: 'inherit' });
  }
}
