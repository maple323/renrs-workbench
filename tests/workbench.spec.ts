import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { validateStory, type StoryNode } from '@rain/scenario';

const catalog = Object.fromEntries(['in-a-grove', 'tell-tale-heart', 'the-intercept'].map((id) => {
  const result = validateStory(JSON.parse(readFileSync(new URL(`../stories/${id}/story.json`, import.meta.url), 'utf8')));
  if (!result.ok) throw new Error(result.issues.join('\n'));
  return [id, result] as const;
}));
const root = (page: Page) => page.locator('.ra-root');
const selector = (page: Page) => page.getByLabel('切换剧本');
const line = (page: Page) => page.locator('[data-beat-text]');
const offline = (id: string) => new URL(`../dist/offline/${id}.html`, import.meta.url).href;

async function perform(page: Page, node: StoryNode) {
  await expect(root(page)).toHaveAttribute('data-node', node.id);
  for (const [index, beat] of node.beats.entries()) {
    await expect(line(page)).toHaveText(beat.text);
    if (beat.artifact) await expect(page.locator('[data-artifact]')).toContainText(beat.artifact.title);
    if (index < node.beats.length - 1) {
      await expect(page.locator('[data-choice-to]')).toHaveCount(0);
      await page.locator('[data-advance]').click();
    }
  }
}

for (const [id, { story, summary }] of Object.entries(catalog)) {
  test(`${id}: direct link and all three endings use real choices`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const nodes = new Map(story.nodes.map((node) => [node.id, node]));
    for (const [ending, path] of Object.entries(summary.endingPaths)) {
      await page.goto(`/?story=${id}`);
      await expect(selector(page)).toHaveValue(id);
      await expect(root(page)).toHaveAttribute('data-theme', story.theme!);
      await page.locator('[data-start="silent"]').click();
      for (const step of path) {
        await perform(page, nodes.get(step.from)!);
        await page.locator(`[data-choice-to="${step.to}"]`).getByText(step.label, { exact: true }).click();
      }
      await perform(page, nodes.get(ending)!);
      await expect(page.locator('[data-restart]')).toBeVisible();
    }
    expect(errors).toEqual([]);
  });

  test(`${id}: offline HTML contains only its own story and makes no network requests`, async ({ page, context }) => {
    const network: string[] = [];
    const errors: string[] = [];
    page.on('request', (request) => { if (/^https?:/.test(request.url())) network.push(request.url()); });
    page.on('pageerror', (error) => errors.push(error.message));
    await context.setOffline(true);
    await page.goto(offline(id));
    await expect(root(page)).toHaveAttribute('data-theme', story.theme!);
    await expect(selector(page)).toHaveCount(0);
    expect(JSON.parse(await page.locator('#workbench-story').textContent() ?? '').id).toBe(id);
    if (id === 'the-intercept') {
      const notice = await page.locator('#story-license').evaluate((el) => (el as HTMLTemplateElement).content.textContent);
      expect(notice).toContain('Copyright (c) 2016 inkle Ltd.');
      expect(notice).toContain('Permission is hereby granted');
    }
    await page.locator('[data-start="silent"]').click();
    await perform(page, story.nodes.find((node) => node.id === story.start)!);
    expect(network).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('switch, browser back, bad deep link and small viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?story=missing');
  await expect(selector(page)).toHaveValue('in-a-grove');
  await page.locator('[data-start="silent"]').click();
  await selector(page).selectOption('tell-tale-heart');
  await expect(page).toHaveURL(/story=tell-tale-heart/);
  await expect(root(page)).toHaveAttribute('data-node', 'intro');
  await selector(page).selectOption('the-intercept');
  await expect(root(page)).toHaveAttribute('data-theme', 'coldwar-dossier');
  await page.goBack();
  await expect(root(page)).toHaveAttribute('data-theme', 'lantern-pulse');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: '离线版' }).click();
  expect((await download).suggestedFilename()).toBe('tell-tale-heart.html');
});

test('local import, failed import retains current playhead, and custom offline edition', async ({ page }) => {
  await page.goto('/?story=the-intercept');
  const file = new URL('../examples/minimal/story.json', import.meta.url);
  const input = page.getByLabel('选择剧本 JSON');
  await input.setInputFiles({ name: 'local.json', mimeType: 'application/json', buffer: readFileSync(file) });
  await expect(selector(page)).toHaveValue('local');
  await page.locator('[data-start="silent"]').click();
  await expect(root(page)).toHaveAttribute('data-node', 'desk');
  await input.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{invalid') });
  await expect(page.getByRole('alert')).toContainText('有效的 JSON');
  await expect(root(page)).toHaveAttribute('data-node', 'desk');
  await page.locator('[data-advance]').click();
  await expect(page.locator('[data-artifact]')).toContainText('印鉴无误');
  await page.locator('[data-choice-to="done"]').click();
  await expect(root(page)).toHaveAttribute('data-node', 'done');
  await page.goto(new URL('../dist/compat/custom.html', import.meta.url).href);
  await page.locator('[data-start="silent"]').click();
  await expect(root(page)).toHaveAttribute('data-node', 'desk');
});

test('audible lantern HUD follows the audio clock and speeds up', async ({ page }) => {
  const { story, summary } = catalog['tell-tale-heart']!;
  const nodes = new Map(story.nodes.map((node) => [node.id, node]));
  await page.goto('/?story=tell-tale-heart');
  await page.locator('[data-start="sound"]').click();
  const observed: number[] = [];
  const pulse = page.locator('[data-heartbeat-bpm]');
  for (const step of summary.endingPaths.confession!) {
    const node = nodes.get(step.from)!;
    if (node.audio.beds.some((sound) => sound.startsWith('heartbeat_'))) {
      await expect(pulse).toHaveAttribute('data-heartbeat-clock', 'audio');
      const bpm = Number(await pulse.getAttribute('data-heartbeat-bpm'));
      if (bpm && !observed.includes(bpm)) observed.push(bpm);
    }
    await perform(page, node);
    await page.locator(`[data-choice-to="${step.to}"]`).getByText(step.label, { exact: true }).click();
  }
  expect(observed).toHaveLength(3);
  expect(observed).toEqual([...observed].sort((a, b) => a - b));
});
