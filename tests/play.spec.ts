import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import type { Story } from '@rain/scenario';

const story = JSON.parse(readFileSync(new URL('../stories/rain-archive-v2/story.json', import.meta.url), 'utf8')) as Story;
const offline = new URL('../dist/offline/rain-archive-v2.html', import.meta.url).href;
const root = (page: Page) => page.locator('.ra-root');
const advance = (page: Page) => page.locator('[data-advance]');
const line = (page: Page) => page.locator('[data-beat-text]');
type Step = [from: string, choice: number, to: string];
const scene = (id: string) => {
  const result = story.nodes.find((node) => node.id === id);
  if (!result) throw new Error(`Missing scene ${id}`);
  return result;
};

async function visit(page: Page, id: string) {
  await expect(root(page)).toHaveAttribute('data-node', id);
  if (id === 'intro') return;
  await expect(page.getByRole('heading', { name: scene(id).title, exact: true })).toBeVisible();
}

async function perform(page: Page, id: string, start = 0) {
  const beats = scene(id).beats;
  await visit(page, id);
  for (let i = start; i < beats.length; i++) {
    const beat = beats[i]!;
    await expect(root(page)).toHaveAttribute('data-beat', String(i));
    await expect(line(page)).toHaveCount(1);
    await expect(line(page)).toHaveText(beat.text);
    if (beat.artifact) await expect(page.locator('[data-artifact]')).toContainText(beat.artifact.title);
    if (i < beats.length - 1) {
      await expect(page.locator('[data-choice-to]')).toHaveCount(0);
      await advance(page).click();
    }
  }
}

function choice(page: Page, from: string, index: number) {
  const step = scene(from).choices[index];
  if (!step) throw new Error(`Invalid test route: ${from} choice ${index}`);
  return page.locator(`[data-choice-to="${step.to}"]`).filter({ hasText: step.label });
}

async function follow(page: Page, route: Step[]) {
  for (const [from, index, to] of route) {
    await perform(page, from);
    await choice(page, from, index).click();
    await visit(page, to);
  }
}

const toCredits: Step[] = [
  ['studio', 1, 'pan'], ['pan', 0, 'logbook'], ['logbook', 1, 'credits'],
];
const hidden: Step[] = [
  ['studio', 0, 'tape'], ['tape', 0, 'whisper'], ['whisper', 0, 'logbook'],
  ['logbook', 0, 'crew'], ['crew', 0, 'umbrella'], ['umbrella', 0, 'credits'],
];
const endings: Record<string, Step[]> = {
  silence: [['credits', 0, 'silence']],
  thunder: [['credits', 1, 'rehearsal'], ['rehearsal', 0, 'early'], ['early', 0, 'thunder']],
  city: [['credits', 2, 'city']],
};

for (const mode of ['web', 'offline']) {
  for (const [ending, finale] of Object.entries(endings)) {
    test(`${mode}: exact beats, plays ${ending}; incomplete clue set hides archive`, async ({ page, context }) => {
      const issues: string[] = [];
      const network: string[] = [];
      page.on('pageerror', (error) => issues.push(error.message));
      page.on('request', (request) => {
        if (/^https?:/.test(request.url())) network.push(request.url());
      });
      if (mode === 'offline') await context.setOffline(true);
      await page.goto(mode === 'offline' ? offline : '/');
      await page.locator('[data-start="silent"]').click();
      await follow(page, toCredits);
      await perform(page, 'credits');
      await expect(page.locator('[data-choice-to="switch"]')).toHaveCount(0);
      await choice(page, 'credits', finale[0]![1]).click();
      await follow(page, finale.slice(1));
      await expect(page.locator('.ra-air')).toHaveText('ON AIR');
      if (ending === 'silence') {
        await expect(advance(page)).toHaveAttribute('aria-disabled', 'true');
        await expect(line(page)).toHaveText('三秒安静');
      }
      await perform(page, ending);
      if (ending === 'thunder') await expect(page.locator('canvas[data-lamp="rise"][data-weather="storm"]')).toHaveCount(1);
      await page.locator('[data-restart]').click();
      await visit(page, 'intro');
      await page.locator('[data-start="silent"]').click();
      await visit(page, 'studio');
      await expect(root(page)).toHaveAttribute('data-beat', '0');
      await expect(page.locator('[data-clue-count="0"]')).toBeVisible();
      if (mode === 'offline') expect(network).toEqual([]);
      expect(issues).toEqual([]);
    });
  }

  test(`${mode}: all three entry clues, real silent pause, archive on phone`, async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const issues: string[] = [];
    const network: string[] = [];
    page.on('pageerror', (error) => issues.push(error.message));
    page.on('request', (request) => {
      if (/^https?:/.test(request.url())) network.push(request.url());
    });
    if (mode === 'offline') await context.setOffline(true);
    await page.goto(mode === 'offline' ? offline : '/');
    await page.locator('[data-start="silent"]').click();
    await follow(page, hidden.slice(0, 2));
    await expect(root(page)).toHaveAttribute('data-mix', 'right');
    await expect(root(page)).toHaveAttribute('data-gain-db', '18');
    await expect(page.locator('[data-clue-count="1"]')).toBeVisible();
    await follow(page, hidden.slice(2, -1));
    await expect(advance(page)).toHaveAttribute('aria-disabled', 'true');
    await follow(page, hidden.slice(-1));
    await expect(page.locator('[data-clue-count="3"]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await follow(page, [['credits', 3, 'switch'], ['switch', 0, 'archive']]);
    await expect(line(page)).toHaveText('先播原带三秒留白');
    await expect(advance(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('[data-restart]')).toHaveCount(0);
    await perform(page, 'archive');
    await expect(page.locator('.ra-air')).toHaveText('ON AIR');
    await expect(page.locator('[data-artifact]')).toContainText('ARC-0000');
    await expect(page.locator('canvas[data-lamp="galaxy"]')).toBeVisible();
    if (mode === 'offline') expect(network).toEqual([]);
    expect(issues).toEqual([]);
  });
}

test('single current line, keyboard advance, and effect cues appear only on their beats', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-start="silent"]').click();
  await expect(line(page)).toHaveText('「陈默，十分钟。台长今晚也在车里听，别出岔子。」');
  await expect(page.locator('[data-speaker]')).toHaveText('林导播');
  await expect(page.locator('[data-artifact]')).toHaveCount(0);
  await advance(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-artifact]')).toContainText('气象局核验单');
  await expect(page.locator('[data-speaker]')).toHaveText('陈默');
  await advance(page).click();
  await expect(root(page)).toHaveAttribute('data-stage-shake', 'true');
  await advance(page).click();
  await expect(line(page)).toHaveText('「把！带！子！关！了！别播！那场雨是我外婆拿锅炒的！」');
  await expect(page.locator('[data-choice-to]')).toHaveCount(0);
  await advance(page).click();
  await expect(page.locator('[data-choice-to]')).toHaveCount(2);
  await choice(page, 'studio', 0).click();
  await expect(root(page)).toHaveAttribute('data-waveform', 'inspect');
  await follow(page, [['tape', 1, 'pan'], ['pan', 1, 'tape']]);
  await expect(root(page)).toHaveAttribute('data-beat', '0');
});

test('user gesture starts audio; scripted +18 and solo affect actual monitoring; restart resets', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-start="sound"]').click();
  await expect(page.locator('[data-audio-toggle]')).toHaveText('关闭声音');
  await follow(page, [['studio', 0, 'tape'], ['tape', 0, 'whisper']]);
  await expect(root(page)).toHaveAttribute('data-mix', 'right');
  await expect(root(page)).toHaveAttribute('data-gain-db', '18');
  const levels = page.locator('.ra-wave-levels span');
  await expect(levels.nth(0)).toHaveText('−∞');
  await expect(levels.nth(1)).toHaveText(/^-?\d+$/);
  await page.getByRole('button', { name: '只听左声道' }).click();
  await expect(levels.nth(1)).toHaveText('−∞');
  await follow(page, [
    ['whisper', 0, 'logbook'], ['logbook', 1, 'credits'], ['credits', 2, 'city'],
  ]);
  await perform(page, 'city');
  await page.locator('[data-restart]').click();
  await page.locator('[data-start="silent"]').click();
  await expect(page.locator('[data-audio-toggle]')).toHaveText('开启声音');
  await expect(root(page)).toHaveAttribute('data-mix', 'stereo');
  await expect(root(page)).toHaveAttribute('data-gain-db', '0');
  await expect(levels.nth(0)).toHaveText('−∞');
  await expect(levels.nth(1)).toHaveText('−∞');
});

test('unsupported audio degrades without blocking the clue', async ({ page }) => {
  await page.addInitScript(() => {
    const blocked = function () { throw new Error('Audio unavailable'); };
    Object.defineProperty(window, 'AudioContext', { value: blocked });
    Object.defineProperty(window, 'webkitAudioContext', { value: blocked });
  });
  await page.goto('/');
  await page.locator('[data-start="sound"]').click();
  await expect(page.getByText('此浏览器未能开启声音', { exact: false })).toBeVisible();
  await follow(page, [['studio', 0, 'tape'], ['tape', 0, 'whisper']]);
  await expect(page.locator('[data-clue-count="1"]')).toBeVisible();
});
