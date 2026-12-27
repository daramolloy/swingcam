// The diagnostics bundle is a plain (stored) zip; read it back with Info-ZIP and Python.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { crc32, makeZip, readZip } from '../../src/diag/zip.ts';

describe('makeZip', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('writes a zip that unzip and Python read back byte for byte', () => {
    const json = new TextEncoder().encode(JSON.stringify({ format: 'swingcam-diagnostics/1', a: 1 }));
    const bin = new Uint8Array(70_000).map((_, i) => (i * 31) & 255);
    const zip = makeZip([
      { name: 'diagnostics.json', data: json },
      { name: 'frame.png', data: bin },
    ], new Date(2026, 11, 27, 22, 30, 0));
    const dir = mkdtempSync(join(tmpdir(), 'zip-'));
    const f = join(dir, 'd.zip');
    writeFileSync(f, zip);
    expect(execFileSync('unzip', ['-tq', f]).toString()).toMatch(/No errors/);
    const py = `import zipfile,sys,json\nz=zipfile.ZipFile(sys.argv[1])\nprint(json.dumps({n.filename:len(z.read(n)) for n in z.infolist()}))\nprint(z.read('diagnostics.json').decode())\nprint(z.infolist()[0].date_time)`;
    const out = execFileSync('python3', ['-c', py, f]).toString().trim().split('\n');
    expect(JSON.parse(out[0])).toEqual({ 'diagnostics.json': json.length, 'frame.png': 70_000 });
    expect(JSON.parse(out[1]).format).toBe('swingcam-diagnostics/1');
    expect(out[2]).toBe('(2026, 12, 27, 22, 30, 0)');
  });

  it('reads its own zips back, and a zip made by Info-ZIP with -0 (stored)', () => {
    const a = new Uint8Array([1, 2, 3]), b = new TextEncoder().encode('{"x":1}');
    const back = readZip(makeZip([{ name: 'a.bin', data: a }, { name: 'b.json', data: b }]));
    expect(Array.from(back.get('a.bin')!)).toEqual([1, 2, 3]);
    expect(new TextDecoder().decode(back.get('b.json'))).toBe('{"x":1}');
    const dir = mkdtempSync(join(tmpdir(), 'zip-'));
    writeFileSync(join(dir, 'x.txt'), 'hello');
    execFileSync('zip', ['-0', '-q', join(dir, 'x.zip'), 'x.txt'], { cwd: dir });
    const z = readZip(new Uint8Array(readFileSync(join(dir, 'x.zip'))));
    expect(new TextDecoder().decode(z.get('x.txt'))).toBe('hello');
  });
});
