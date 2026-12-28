// The demo runs on the FIX3 Pipeline view: from the demo banner the nine stages open on the
// live demo, judged with the demo's own settings (its mat and golfer), the camera stage green or
// amber, and after a demo swing the last-swing source has every stage from that shot.
import { expect, test, type Page } from '@playwright/test';

type Stage = { id: string; status: string; reason: string };
type View = { source: string; label: string; stages: Stage[] };
const view = (page: Page) => page.evaluate(() => (window as unknown as { __swingcamPipeline?: View }).__swingcamPipeline);
const shots = (page: Page) => page.evaluate(() => (window as unknown as { __swingcam?: { shots?: unknown[] } }).__swingcam?.shots?.length ?? 0);

test('the demo opens the Pipeline view on the live demo, then on the demo swing', async ({ page }) => {
  test.setTimeout(420_000);
  await page.goto('./?demo=1&delegate=cpu');
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });
  await page.getByTestId('demo-pipeline').click();
  await expect(page.getByTestId('pipeline')).toBeVisible();
  await page.getByTestId('pipeline-source-live').click();
  await expect.poll(async () => (await view(page))?.stages?.length ?? 0, { timeout: 30_000 }).toBe(9);
  await expect.poll(async () => (await view(page))!.stages[0].reason, { timeout: 30_000 }).toMatch(/\d+ frames/);
  const live = (await view(page))!;
  console.log(`live demo: ${live.stages.map((s) => `${s.id} ${s.status}`).join(', ')} · camera: ${live.stages[0].reason}`);
  expect(live.stages[0].status).not.toBe('red');
  // a demo swing, then its stages
  await expect.poll(() => shots(page), { timeout: 360_000 }).toBeGreaterThan(0);
  await page.getByTestId('pipeline-source-swing').click();
  await expect.poll(async () => (await view(page))?.source).toBe('swing');
  const sw = (await view(page))!;
  console.log(`demo swing: ${sw.stages.map((s) => `${s.id} ${s.status}`).join(', ')}`);
  expect(sw.label).toMatch(/Last swing/);
  for (const id of ['camera', 'pose', 'swing', 'mat', 'flight']) expect(sw.stages.find((s) => s.id === id)?.status, id).not.toBe('red');
});
