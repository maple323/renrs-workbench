import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import type { Story } from '@rain/scenario';

const story = JSON.parse(readFileSync(new URL('../stories/rain-archive-v2/story.json', import.meta.url), 'utf8')) as Story;

const offline = new URL('../dist/offline/rain-archive-v2.html', import.meta.url).href;
const root = (page: Page) => page.locator('.ra-root');

async function visit(page: Page, id: string) {
  await expect(root(page)).toHaveAttribute('data-node', id);
  const node = story.nodes.find((item) => item.id === id);
  if (node) await expect(page.getByRole('heading', { name: node.title, exact: true })).toBeVisible();
}

function choice(page: Page, from: string, index: number) {
  const step = story.nodes.find((item) => item.id === from)?.choices[index];
  if (!step) throw new Error(`Invalid test route: ${from} choice ${index}`);
  return page.locator(`[data-choice-to="${step.to}"]`).filter({ hasText: step.label });
}

async function follow(page: Page, route: [string, number, string][]) {
  for (const [from, index, to] of route) {
    await visit(page, from);
    await choice(page, from, index).click();
    await visit(page, to);
  }
}
const shortRoute: [string, number, string][] = [
  ['studio', 1, 'pan'], ['pan', 1, 'logbook'], ['logbook', 1, 'umbrella'],
  ['umbrella', 1, 'rehearsal'], ['rehearsal', 1, 'switch'],
];
const hidden: [string, number, string][] = [
  ['tape', 0, 'pan'], ['pan', 0, 'whisper'], ['whisper', 0, 'logbook'],
  ['logbook', 0, 'crew'], ['crew', 0, 'umbrella'], ['umbrella', 0, 'credits'],
  ['credits', 0, 'rehearsal'], ['rehearsal', 0, 'early'], ['early', 0, 'switch'],
];

for (const mode of ['web', 'offline']) for (const [index, ending] of ['silence', 'thunder', 'city'].entries()) {
  test(`${mode}: plays ${ending}, hides the archive without clues`, async ({ page, context }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    if (mode === 'offline') await context.setOffline(true);
    await page.goto(mode === 'offline' ? offline : '/');
    await page.locator('[data-start="silent"]').click();
    await follow(page, shortRoute);
    await expect(page.locator('[data-choice-to="archive"]')).toHaveCount(0);
    await follow(page, [['switch', index, ending]]);
    await expect(page.locator('.ra-air')).toHaveText('ON AIR');
    if (ending === 'thunder') await expect(page.locator('canvas[data-lamp="rise"][data-weather="storm"]')).toHaveCount(1);
    await page.locator('[data-restart]').click();
    await visit(page, 'intro');
    await page.locator('[data-start="silent"]').click();
    await visit(page, 'studio');
    expect(errors).toEqual([]);
  });
}

for (const mode of ['web', 'offline']) {
  test(`${mode}: right-only clue, artifacts and hidden end on phone`, async ({ page, context }) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors: string[] = [];
    const network: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => {
      if (/^https?:/.test(request.url())) network.push(request.url());
    });
    if (mode === 'offline') await context.setOffline(true);
    await page.goto(mode === 'offline' ? offline : '/');
    await page.locator('[data-start="silent"]').click();
    await follow(page, [['studio', 0, 'tape']]);
    await expect(choice(page, 'tape', 0)).toHaveAttribute('aria-disabled', 'true');
    await page.getByRole('button', { name: '只听左声道' }).click();
    await expect(choice(page, 'tape', 0)).toHaveAttribute('aria-disabled', 'true');
    await page.getByRole('button', { name: '只听右声道' }).click();
    await expect(root(page)).toHaveAttribute('data-mix', 'right');
    for (const step of hidden) {
      await follow(page, [step]);
      if (step[2] === 'logbook') await expect(page.locator('[data-artifact]')).toContainText('放映队工作簿');
      if (step[2] === 'crew') await expect(page.locator('[data-artifact]')).toContainText('三张饭票');
      if (step[2] === 'credits') await expect(page.locator('[data-artifact]')).toContainText('第三行报幕词');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await expect(page.locator('[data-clue-count="3"]')).toBeVisible();
    await follow(page, [['switch', 3, 'archive']]);
    await expect(page.locator('.ra-air')).toHaveText('ON AIR');
    // The standalone document itself is the only local file request.
    if (mode === 'offline') {
      expect(network).toEqual([]);
    }
    expect(errors).toEqual([]);
  });
}

test('user gesture starts WebAudio and channel isolation changes the monitor', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-start="sound"]').click();
  await expect(page.locator('[data-audio-toggle]')).toHaveText('关闭声音');
  await follow(page, [['studio', 0, 'tape']]);
  await page.getByRole('button', { name: '只听右声道' }).click();
  const levels = page.locator('.ra-wave-levels span');
  await expect(levels.nth(0)).toHaveText('−∞');
  await expect(levels.nth(1)).toHaveText(/^-?\d+$/);
  await page.getByRole('button', { name: '只听左声道' }).click();
  await expect(levels.nth(1)).toHaveText('−∞');
  await page.locator('[data-audio-toggle]').click();
  await expect(page.locator('[data-audio-toggle]')).toHaveText('开启声音');
  await expect(levels.nth(0)).toHaveText('−∞');
  await page.locator('[data-audio-toggle]').click();
  await expect(page.locator('[data-audio-toggle]')).toHaveText('关闭声音');
  await follow(page, [
    ['tape', 1, 'pan'], ['pan', 1, 'logbook'], ['logbook', 1, 'umbrella'],
    ['umbrella', 1, 'rehearsal'], ['rehearsal', 1, 'switch'], ['switch', 0, 'silence'],
  ]);
  await page.locator('[data-restart]').click();
  await page.locator('[data-start="silent"]').click();
  await expect(page.locator('[data-audio-toggle]')).toHaveText('开启声音');
  await expect(root(page)).toHaveAttribute('data-mix', 'stereo');
  await expect(levels.nth(0)).toHaveText('−∞');
  await expect(levels.nth(1)).toHaveText('−∞');
});

test('audio unavailable falls back without blocking the first choice', async ({ page }) => {
  await page.addInitScript(() => {
    const blocked = function () { throw new Error('Audio unavailable'); };
    Object.defineProperty(window, 'AudioContext', { value: blocked });
    Object.defineProperty(window, 'webkitAudioContext', { value: blocked });
  });
  await page.goto('/');
  await page.locator('[data-start="sound"]').click();
  await expect(page.getByText('此浏览器未能开启声音', { exact: false })).toBeVisible();
  await follow(page, [['studio', 0, 'tape']]);
  await page.getByRole('button', { name: '只听右声道' }).click();
  await follow(page, [['tape', 0, 'pan']]);
});
