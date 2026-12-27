import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Make the synthetic fake-camera clip if it is missing or older than its generator.
export default function globalSetup() {
  const root = join(import.meta.dirname, '..', '..');
  const clip = join(root, '.cache', 'fakecam.y4m');
  const sources = ['scripts/make-fake-camera.ts', 'tests/helpers/synth.ts'].map((f) => statSync(join(root, f)).mtimeMs);
  if (!existsSync(clip) || statSync(clip).mtimeMs < Math.max(...sources)) {
    execFileSync(process.execPath, [join(root, 'scripts', 'make-fake-camera.ts')], { stdio: 'inherit' });
  }
}
