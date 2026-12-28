// FIX2, headless: build version shown, Mat debug view (live fit, candidates, learn from a tap;
// opened from the Pipeline's mat stage), Re-fit mat (the health card), and Save diagnostics (the download fallback; headless Chromium has no share sheet).
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');

async function start(page: Page, query = '?delegate=cpu') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`./${query}`);
  await page.getByRole('button', { name: /start camera/i }).click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  return errors;
}

const sha = () => {
  const s = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root }).toString().trim();
  return s;
};

test('the build version (git sha and build time) is in the probe, the start screen, Settings and the service worker', async ({ page }) => {
  await page.goto('./?delegate=cpu');
  const v = new RegExp(`v${sha()}(-dirty)? · built \\d{1,2} \\w{3} \\d\\d:\\d\\d`);
  await expect(page.getByTestId('start-version')).toContainText(v);
  await expect(page.getByTestId('probe')).toContainText(v);
  const sw = readFileSync(join(root, 'dist', 'sw.js'), 'utf8');
  expect(sw).toMatch(new RegExp(`const VERSION = '${sha()}(-dirty)?-[0-9a-z]+'`));
  expect(sw).toContain('skipWaiting');
  expect(sw).toContain('clients.claim');
  await page.getByRole('button', { name: /start camera/i }).click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  await expect(page.getByTestId('probe')).toContainText(v);
  await page.getByTestId('settings-button').click();
  await expect(page.getByTestId('settings-version')).toContainText(v);
  await expect(page.getByTestId('probe')).toContainText(/frames \d+ · last .* · readyState \d · (playing|paused) · rVFC (yes|no)/);
});

test('Mat debug shows the live fit with its candidates, and learning the colour from a tap keeps the mat', async ({ page }) => {
  const errors = await start(page);
  // the live mat tools open from the Pipeline's mat stage (no Mat debug button in the top bar)
  await page.getByTestId('pipeline-button').click();
  await page.getByTestId('stage-mat').click();
  await page.getByTestId('pipeline-mat-tools').click();
  const panel = page.getByTestId('mat-debug');
  await expect(panel).toBeVisible();
  // OpenCV.js loads in the background; the first fit follows
  await expect(page.getByTestId('mat-debug-result')).toHaveText('mat found', { timeout: 90_000 });
  await expect(page.getByTestId('mat-candidates')).toContainText('chosen');
  // the mask and outlines are drawn
  const drawn = await page.getByTestId('mat-debug-canvas').evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
    return { w: c.width, n };
  });
  expect(drawn.w).toBe(640);
  expect(drawn.n).toBeGreaterThan(1000);
  await page.screenshot({ path: join(root, '.cache', 'mat-debug.png') });
  // learn from a tap at the centre of the found mat (video coordinates -> screen through the SVG)
  await page.getByTestId('mat-learn').click();
  const target = page.getByTestId('mat-learn-target');
  await expect(target).toBeVisible();
  const corners = await page.evaluate(() => (window as unknown as { __swingcam: { mat: { corners: { x: number; y: number }[] } } }).__swingcam.mat.corners);
  // a plain part of the mat, away from the golfer's feet at the centre: 15 % along, half way across
  const lerp = (p: { x: number; y: number }, q: { x: number; y: number }, t: number) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  const c = lerp(lerp(corners[0], corners[1], 0.15), lerp(corners[3], corners[2], 0.15), 0.5);
  const screen = await target.evaluate((svg: SVGSVGElement, p) => {
    const m = svg.getScreenCTM()!;
    const q = new DOMPoint(p.x, p.y).matrixTransform(m);
    return { x: q.x, y: q.y };
  }, c);
  await page.mouse.click(screen.x, screen.y);
  await expect(target).toBeHidden();
  const color = await page.evaluate(() => JSON.parse(localStorage.getItem('swingcam.settings.v1')!).matColor);
  console.log('learned mat colour', JSON.stringify(color));
  expect(color.hueMin).not.toBe(70); // changed from the default
  // the synthetic mat green is hue ~129 (through the fake camera's YUV round trip)
  expect(color.hueMin).toBeLessThan(129);
  expect(color.hueMax).toBeGreaterThan(129);
  await expect(page.getByTestId('mat-debug-result')).toHaveText('mat found', { timeout: 10_000 });
  expect(errors).toEqual([]);
});

test('Reset mat drops dragged corners and re-fits at once', async ({ page }) => {
  await start(page);
  // the mat state is the health card's mat row; corners are dragged from the Pipeline's mat stage
  await page.getByTestId('health-chip').click();
  const matButton = page.getByTestId('health-mat-value');
  await expect(matButton).toContainText('✓', { timeout: 90_000 });
  // drag a corner: manual
  await page.getByTestId('pipeline-button').click();
  await page.getByTestId('stage-mat').click();
  await page.getByTestId('pipeline-mat-corners').click();
  const corner = page.getByTestId('corner-0');
  const b = (await corner.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 80, b.y - 60, { steps: 5 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByTestId('health-chip').click();
  await expect(matButton).toContainText('(manual)');
  await page.getByTestId('reset-mat').click();
  await expect(page.getByTestId('health-mat-reason')).toContainText(/Mat found \((poly|minAreaRect), [\d.]+ mm per px\)/);
  await expect(matButton).toContainText('✓');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('swingcam.settings.v1')!).manualCorners);
  expect(saved).toBeNull();
});

test('Save diagnostics builds one zip with the JSON, the frame, the mask and the debug picture', async ({ page }) => {
  await start(page);
  await page.getByTestId('health-chip').click();
  await expect(page.getByTestId('health-mat-value')).toContainText('✓', { timeout: 90_000 });
  await page.getByTestId('settings-button').click();
  const download = page.waitForEvent('download');
  await page.getByTestId('save-diagnostics').click();
  const d = await download;
  expect(d.suggestedFilename()).toMatch(/^swingcam-diag-[0-9a-f]{7}(-dirty)?-\d{8}-\d{6}\.zip$/);
  const path = join(root, 'test-results', 'diag.zip');
  await d.saveAs(path);
  const py = `import zipfile,sys,json,struct
z=zipfile.ZipFile(sys.argv[1])
names=sorted(z.namelist())
j=json.loads(z.read('diagnostics.json'))
def dims(n):
    b=z.read(n); assert b[:8]==b'\\x89PNG\\r\\n\\x1a\\n'; return list(struct.unpack('>II', b[16:24]))
print(json.dumps({'names':names,'format':j['format'],'sha':j['version']['sha'],'probe':j['probe'],'fit':j['mat']['fit'] is not None,'cands':len(j['matDebug']['candidates']),'ua':j['device']['userAgent'][:20],'frame':dims('frame.png'),'mask':dims('mask.png'),'debug':dims('mat-debug.png'),'track':j['camera']['settings'].get('width')}))`;
  const out = JSON.parse(execFileSync('python3', ['-c', py, path]).toString());
  console.log('diagnostics', JSON.stringify(out));
  // the four FIX2 files at the top level; since FIX3 also the Pipeline snapshot images under pipeline/
  expect(out.names.filter((n: string) => !n.startsWith('pipeline/'))).toEqual(['diagnostics.json', 'frame.png', 'mask.png', 'mat-debug.png']);
  expect(out.names.filter((n: string) => n.startsWith('pipeline/')).every((n: string) => /^pipeline\/[a-z]+(-\d{3})?\.(png|jpg)$/.test(n))).toBe(true);
  expect(out.format).toBe('swingcam-diagnostics/1');
  expect(out.sha).toMatch(new RegExp(`^${sha()}`));
  expect(out.probe).toContain('fps');
  expect(out.fit).toBe(true);
  expect(out.cands).toBeGreaterThan(0);
  expect(out.frame).toEqual([640, 360]);
  expect(out.mask).toEqual([640, 360]);
  expect(out.debug).toEqual([640, 360]);
  expect(out.track).toBe(640);
  await expect(page.getByTestId('diag-status')).toContainText(/Saved swingcam-diag-/);
});
