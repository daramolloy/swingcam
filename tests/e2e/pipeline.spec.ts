// Pipeline debug view on the stepped synthetic clip, headless: every stage renders and reports
// green on the last swing (a screenshot of each goes to .cache/shots); a diagnostics file saved
// from it loads back in (also with the camera off, as on the laptop) and re-runs stages 5-9 to
// the same results.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
const CLIP = join(root, '.cache', 'fakecam.webm');
const SHOTS = join(root, '.cache', 'shots');
const IDS = ['camera', 'pose', 'swing', 'ring', 'mat', 'divot', 'speed', 'launch', 'flight'];

type View = { source: string; label: string; stages: { id: string; status: string; reason: string; metrics: { label: string; value: string }[] }[] };
const view = (page: Page) => page.evaluate(() => (window as unknown as { __swingcamPipeline: View }).__swingcamPipeline);

test('every stage renders green on the last swing; a saved diagnostics file replays stages 5-9', async ({ page, context }) => {
  test.setTimeout(600_000);
  mkdirSync(SHOTS, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route('**/fakecam.webm', (r) => r.fulfill({ path: CLIP, contentType: 'video/webm' }));
  await page.goto('./?clip=fakecam.webm&clipfps=30&delegate=cpu');
  await page.getByRole('button', { name: /start camera/i }).click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __swingcam: { shots?: unknown[] } }).__swingcam.shots?.length ?? 0), { timeout: 420_000 }).toBeGreaterThan(0);

  await page.getByTestId('pipeline-button').click();
  await expect(page.getByTestId('pipeline')).toBeVisible();
  await expect(page.getByTestId('pipeline-source-swing')).toHaveClass(/bg-white/);
  // OpenCV is ready (the mat was fitted during the swing): all nine stages computed
  await expect.poll(async () => (await view(page))?.stages?.length ?? 0, { timeout: 60_000 }).toBe(9);
  const swing = await view(page);
  for (const s of swing.stages) console.log(`  ${s.id}: ${s.status} — ${s.reason}`);
  for (const [i, id] of IDS.entries()) {
    await page.getByTestId(`stage-${id}`).click();
    const card = page.getByTestId('stage-card');
    await expect(card).toHaveAttribute('data-stage', id);
    await expect(card, `${id}: ${swing.stages[i].reason}`).toHaveAttribute('data-status', 'green');
    // the picture is drawn (not just the background)
    const inked = await page.getByTestId('stage-canvas').evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      const seen = new Set<number>();
      for (let k = 0; k < d.length; k += 4 * 97) seen.add((d[k] >> 4) * 256 + (d[k + 1] >> 4) * 16 + (d[k + 2] >> 4));
      return seen.size;
    });
    expect(inked, `${id} picture`).toBeGreaterThan(20);
    await page.screenshot({ path: join(SHOTS, `${String(i + 1).padStart(2, '0')}-${id}.png`) });
  }
  await expect(page.getByText('No broken stage')).toBeVisible();
  // step forward and back
  await page.getByTestId('stage-prev').click();
  await expect(page.getByTestId('stage-card')).toHaveAttribute('data-stage', 'launch');
  await page.getByTestId('stage-next').click();
  await expect(page.getByTestId('stage-card')).toHaveAttribute('data-stage', 'flight');

  // the live source renders too (stages 3-9 from the last swing)
  await page.getByTestId('pipeline-source-live').click();
  await expect.poll(async () => (await view(page)).source).toBe('live');
  await expect.poll(async () => (await view(page)).stages.length).toBe(9);

  // save diagnostics from the last swing, then load the file back in
  await page.getByTestId('pipeline-source-swing').click();
  await expect.poll(async () => (await view(page)).source).toBe('swing');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save diagnostics' }).click();
  const d = await download;
  const zip = join(root, '.cache', 'pipeline-diag.zip');
  await d.saveAs(zip);
  await page.getByTestId('pipeline-file').setInputFiles(zip);
  await expect.poll(async () => (await view(page)).source, { timeout: 60_000 }).toBe('file');
  await expect.poll(async () => (await view(page)).stages.length, { timeout: 60_000 }).toBe(9);
  const file = await view(page);
  for (const id of ['mat', 'divot', 'speed', 'launch', 'flight']) {
    const a = swing.stages.find((s) => s.id === id)!, b = file.stages.find((s) => s.id === id)!;
    expect(b.status, `${id} from the file: ${b.reason}`).toBe('green');
    // the same result from the file as from the swing in memory
    expect(b.reason.replace(/\d+ ms/g, '')).toBe(a.reason.replace(/\d+ ms/g, ''));
  }
  await page.getByTestId('stage-flight').click();
  await page.screenshot({ path: join(SHOTS, '10-file-replay-flight.png') });
  expect(errors).toEqual([]);

  // the laptop: no camera at all, Pipeline from the start screen, load the file
  const laptop = await context.newPage();
  await laptop.setViewportSize({ width: 1440, height: 1000 });
  await laptop.goto('./');
  await laptop.getByTestId('start-pipeline').click();
  await laptop.getByTestId('pipeline-file').setInputFiles(zip);
  await expect.poll(async () => (await view(laptop))?.stages?.length ?? 0, { timeout: 120_000 }).toBe(9);
  // OpenCV loads on open; wait until the mat stage has run
  await expect.poll(async () => (await view(laptop)).stages[4].status, { timeout: 120_000 }).toBe('green');
  const off = await view(laptop);
  for (const id of ['mat', 'divot', 'speed', 'launch', 'flight']) expect(off.stages.find((s) => s.id === id)!.status, id).toBe('green');
  await laptop.getByTestId('stage-mat').click();
  await laptop.screenshot({ path: join(SHOTS, '11-laptop-replay-mat.png') });
});

test('the pipeline view fits a phone in portrait', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  await page.getByTestId('start-pipeline').click();
  await expect(page.getByTestId('pipeline')).toBeVisible();
  await expect(page.getByTestId('pipeline-source-file')).toBeVisible();
  const b = (await page.getByTestId('pipeline-close').boundingBox())!;
  expect(b.x + b.width).toBeLessThanOrEqual(390);
});
