// v2 app shell (ticket A): layouts at phone / tablet / laptop sizes in both orientations, the
// guided first-run setup walked on the stepped synthetic clip, session stats, a drill, the
// measured / estimated / modelled badges and the confidence bar, and accessibility basics.
import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

const CLIP = join(import.meta.dirname, '../../.cache/fakecam.webm');

const VIEWPORTS = [
  { name: 'phone portrait', width: 390, height: 844 },
  { name: 'phone landscape', width: 844, height: 390 },
  { name: 'tablet landscape', width: 1024, height: 768 },
  { name: 'tablet portrait', width: 768, height: 1024 },
  { name: 'laptop', width: 1440, height: 900 },
];

/** SHOTS=<dir> saves screenshots of each layout (for review; off in normal runs). */
async function snap(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));
  await page.screenshot({ path: join(process.env.SHOTS, `${name}.png`) });
}

/** Nothing sticks out of the viewport: no page scroll, and every visible shell part is inside it. */
async function expectNoOverflow(page: Page, label: string) {
  // measure the settled layout, not a panel halfway through its entry animation
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));
  const r = await page.evaluate(() => {
    const vw = window.innerWidth, vh = window.innerHeight;
    const de = document.documentElement;
    const out: string[] = [];
    if (de.scrollWidth > vw + 1) out.push(`page scrollWidth ${de.scrollWidth} > ${vw}`);
    if (de.scrollHeight > vh + 1) out.push(`page scrollHeight ${de.scrollHeight} > ${vh}`);
    const ids = ['topbar', 'nav', 'clubs', 'badge', 'probe', 'onboarding', 'metrics', 'confidence', 'stats', 'drills', 'drill-hud', 'settings', 'history', 'shot-panel'];
    for (const id of ids) {
      for (const el of document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)) {
        const b = el.getBoundingClientRect();
        if (b.width === 0 || b.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
        if (b.left < -1 || b.top < -1 || b.right > vw + 1 || b.bottom > vh + 1)
          out.push(`${id} [${b.left.toFixed(0)},${b.top.toFixed(0)},${b.right.toFixed(0)},${b.bottom.toFixed(0)}] outside ${vw}x${vh}`);
        // text wider than its box (clipped labels), outside scroll containers
        if (el.scrollWidth > el.clientWidth + 2 && !['auto', 'scroll'].includes(getComputedStyle(el).overflowX))
          out.push(`${id} content ${el.scrollWidth} wider than ${el.clientWidth}`);
      }
    }
    return out;
  });
  expect(r, label).toEqual([]);
}

test.describe('layouts', () => {
  for (const vp of VIEWPORTS) {
    test(`${vp.name} ${vp.width}x${vp.height}: first-run setup, stats, drills and settings fit`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('./');
      const ob = page.getByTestId('onboarding');
      await expect(ob).toBeVisible();
      await expect(ob).toHaveAttribute('data-step', 'place');
      await expect(ob).toContainText(/face-on/i);
      await expect(ob).toContainText(/mat/i);
      await expect(page.getByRole('button', { name: /start camera/i })).toBeVisible();
      await expectNoOverflow(page, `${vp.name} setup`);
      await snap(page, `setup-${vp.width}x${vp.height}`);
      for (const panel of ['stats', 'drills', 'settings', 'history']) {
        await page.getByTestId(`${panel}-button`).click();
        await expect(page.getByTestId(panel)).toBeVisible();
        await expectNoOverflow(page, `${vp.name} ${panel}`);
        if (panel === 'drills' || panel === 'stats') await snap(page, `${panel}-empty-${vp.width}x${vp.height}`);
        await page.getByTestId(panel).getByRole('button', { name: /close/i }).click();
        await expect(page.getByTestId(panel)).toBeHidden();
      }
      expect(errors).toEqual([]);
    });
  }
});

test('walks the first-run setup on the synthetic clip, then stats, a drill, badges and the confidence bar', async ({ page }) => {
  test.setTimeout(900_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.route('**/fakecam.webm', (r) => r.fulfill({ path: CLIP, contentType: 'video/webm' }));
  await page.goto('./?clip=fakecam.webm&clipfps=30&delegate=cpu');
  const ob = page.getByTestId('onboarding');

  // 1. place the device
  await expect(ob).toHaveAttribute('data-step', 'place');
  await ob.getByRole('button', { name: /start camera/i }).click();
  await expect(page.locator('body')).toHaveAttribute('data-ready', '1', { timeout: 120_000 });

  // 2. frame check: the golfer is in view
  await expect(ob).toHaveAttribute('data-step', 'frame');
  await expect(ob.getByTestId('check-person')).toHaveAttribute('data-ok', '1', { timeout: 180_000 });
  await snap(page, 'walk-1-frame-check');
  await ob.getByRole('button', { name: /next/i }).click();

  // 3. mat lock (OpenCV loads in the background, then the mat is fitted)
  await expect(ob).toHaveAttribute('data-step', 'mat');
  const lock = ob.getByRole('button', { name: /lock mat/i });
  await expect(lock).toBeEnabled({ timeout: 240_000 });
  await snap(page, 'walk-2-mat-lock');
  await lock.click();

  // 4. test swing: the clip has one swing every 6 s
  await expect(ob).toHaveAttribute('data-step', 'swing');
  await expect(ob).toHaveAttribute('data-step', 'done', { timeout: 600_000 });
  await snap(page, 'walk-3-done');
  await expect(ob).toBeHidden({ timeout: 15_000 });
  expect(await page.evaluate(() => localStorage.getItem('swingcam.onboarded.v1'))).toBe('1');

  // the shot: big numbers with badges and a confidence bar
  const hud = page.getByTestId('metrics');
  await expect(hud).toContainText('Carry');
  await expect(hud.locator('[data-badge="modelled"]').first()).toBeVisible();
  await expect(hud.locator('[data-badge="measured"]').first()).toBeVisible();
  const conf = hud.getByTestId('confidence');
  await expect(conf).toHaveAttribute('role', 'meter');
  const v = Number(await conf.getAttribute('aria-valuenow'));
  expect(v).toBeGreaterThan(0);
  expect(v).toBeLessThanOrEqual(100);
  const shotPanel = page.getByTestId('shot-panel');
  await expect(shotPanel.locator('[data-badge]').first()).toBeVisible();
  await expectNoOverflow(page, 'tablet after the test swing');
  await snap(page, 'shot-panel-1024x768');
  await shotPanel.getByRole('button', { name: /close/i }).click();
  await snap(page, 'hud-1024x768');

  // session stats
  await page.getByTestId('stats-button').click();
  const stats = page.getByTestId('stats');
  await expect(stats).toContainText(/session/i);
  await expect(stats.getByTestId('stats-shots')).toHaveText(/^[1-9]\d*$/);
  await expect(stats.getByTestId('stats-club-7i')).toBeVisible();
  for (const vp of [VIEWPORTS[0], VIEWPORTS[1], VIEWPORTS[4]]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await expectNoOverflow(page, `${vp.name} stats with a shot`);
    await snap(page, `stats-${vp.width}x${vp.height}`);
  }
  await page.setViewportSize({ width: 1024, height: 768 });
  await stats.getByRole('button', { name: /close/i }).click();

  // a drill: tempo 3:1, then the next swing of the clip is judged
  await page.getByTestId('drills-button').click();
  const drills = page.getByTestId('drills');
  await drills.getByRole('button', { name: /tempo 3:1/i }).click();
  await drills.getByRole('button', { name: /^start/i }).click();
  await expect(drills).toBeHidden();
  const dh = page.getByTestId('drill-hud');
  await expect(dh).toContainText(/tempo 3:1/i);
  await expect(dh).toHaveAttribute('data-shots', '0');
  await expect(dh).toContainText(/3\.0:1/);
  await expect(dh).toHaveAttribute('data-shots', '1', { timeout: 600_000 });
  await expect(dh).toContainText(/streak/i);
  for (const vp of [VIEWPORTS[0], VIEWPORTS[2], VIEWPORTS[4]]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await expectNoOverflow(page, `${vp.name} drill running`);
    await snap(page, `drill-hud-${vp.width}x${vp.height}`);
  }
  // ending the drill saves score and streak in the drill history
  await dh.getByRole('button', { name: /end/i }).click();
  await page.getByTestId('drills-button').click();
  await expect(drills.getByTestId('drill-history')).toContainText(/tempo 3:1/i);
  await expect(drills.getByTestId('drill-history')).toContainText(/streak/i);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('swingcam.drills.v1') ?? '[]').length)).toBe(1);
  expect(errors).toEqual([]);
});

test('design system and accessibility: fonts, accent, contrast, focus ring, reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./');
  const css = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const body = getComputedStyle(document.body);
    return { accent: cs.getPropertyValue('--accent').trim(), font: body.fontFamily, mono: cs.getPropertyValue('--font-mono'), bg: body.backgroundColor, ink: body.color };
  });
  expect(css.accent.toLowerCase()).toBe('#5eead4');
  expect(css.font).toMatch(/Inter/);
  expect(css.mono).toMatch(/JetBrains Mono/);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('16px "Inter Variable"'))).toBe(true);

  // body text contrast (WCAG AA 4.5:1) and the muted text contrast
  const ratio = await page.evaluate(() => {
    const parse = (c: string) => c.match(/[\d.]+/g)!.slice(0, 3).map(Number);
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const probe = document.createElement('span');
    document.body.append(probe);
    const cr = (fg: string, bg: string) => {
      const a = lum(parse(fg)), b = lum(parse(bg));
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    };
    const bg = getComputedStyle(document.body).backgroundColor;
    probe.style.color = 'var(--ink)';
    const ink = cr(getComputedStyle(probe).color, bg);
    probe.style.color = 'var(--ink-3)';
    const muted = cr(getComputedStyle(probe).color, bg);
    probe.style.color = 'var(--accent)';
    const accent = cr(getComputedStyle(probe).color, bg);
    probe.remove();
    return { ink, muted, accent };
  });
  expect(ratio.ink).toBeGreaterThanOrEqual(7);
  expect(ratio.muted).toBeGreaterThanOrEqual(4.5);
  expect(ratio.accent).toBeGreaterThanOrEqual(4.5);

  // keyboard focus is visible
  await page.keyboard.press('Tab');
  const focus = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const s = getComputedStyle(el);
    return { tag: el.tagName, outline: s.outlineStyle, width: parseFloat(s.outlineWidth) };
  });
  expect(focus.tag).toBe('BUTTON');
  expect(focus.outline).not.toBe('none');
  expect(focus.width).toBeGreaterThanOrEqual(2);

  // reduced motion: panels open without transitions or animations
  await page.getByTestId('stats-button').click();
  const motion = await page.getByTestId('stats').evaluate((el) => {
    const s = getComputedStyle(el);
    return { t: parseFloat(s.transitionDuration) || 0, a: s.animationName === 'none' ? 0 : parseFloat(s.animationDuration) || 0 };
  });
  expect(motion.t).toBeLessThan(0.02);
  expect(motion.a).toBeLessThan(0.02);

  // panels are labelled dialogs and Escape closes them
  await expect(page.getByRole('dialog', { name: /stats/i })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('stats')).toBeHidden();
});
