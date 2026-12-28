// The MediaPipe privacy patch (scripts/mediapipe-privacy.ts) against the installed bundle.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { patchMediapipe } from '../../scripts/mediapipe-privacy.ts';

const dir = join(import.meta.dirname, '../../node_modules/@mediapipe/tasks-vision');

describe('mediapipe privacy patch', () => {
  for (const f of ['vision_bundle.mjs', 'vision_bundle.cjs']) {
    it(`removes the usage logger's sends and the gstatic default from ${f}`, () => {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src).toContain('odml.pa.googleapis.com');
      const out = patchMediapipe(src);
      // no request URL left (type.googleapis.com/... is a protobuf type name, not a host it calls)
      expect(out.match(/https?:\/\/[a-zA-Z0-9.-]+/g) ?? []).toEqual([]);
      expect(out).not.toContain('setInterval(()=>{this.flush()}');
      expect(out).toContain('flush(t,e){this.j=[];t?.();return;');
    });
  }

  it('fails loudly when the bundle changes', () => {
    expect(() => patchMediapipe('no telemetry here')).toThrow(/mediapipe privacy patch/);
  });
});
