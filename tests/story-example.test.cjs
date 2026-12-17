const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { readStoryFile } = require('../src/frontend/index.js');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('the tutorial JSON can be opened and completed in the reader', async () => {
  const guide = read('docs/STORY_FORMAT.md');
  const example = guide.match(/```json\r?\n([\s\S]*?)\r?\n```/);
  assert.ok(example, 'missing tutorial example');
  const { story } = await readStoryFile(new File([example[1]], 'letter.json'));
  const [, next] = story.pages[story.start].choices[0];
  assert.deepEqual(story.pages[next].choices, []);
});

test('every path in Rain Archive reaches one of its three endings', async () => {
  const data = read('examples/rain-archive.json');
  const { story } = await readStoryFile(new File([data], 'rain-archive.json'));
  const { start, pages } = story;
  const visited = new Set();
  const endings = new Set();

  // Cycles are legal in the reader, but this particular story must always finish.
  function follow(id, trail) {
    assert.ok(!trail.includes(id), `unexpected loop: ${[...trail, id].join(' -> ')}`);
    visited.add(id);
    const { choices, title } = pages[id];
    if (!choices.length) endings.add(title);
    assert.equal(new Set(choices.map(([label]) => label)).size, choices.length, id);
    for (const [, next] of choices) follow(next, [...trail, id]);
  }

  follow(start, []);
  assert.deepEqual(visited, new Set(Object.keys(pages)));
  assert.deepEqual(endings, new Set(['留白三秒', '迟到九年的雷', '阵雨，范围扩大']));
});

test('the spoiler map matches every choice in Rain Archive', () => {
  const { pages } = JSON.parse(read('examples/rain-archive.json'));
  const map = read('docs/RAIN_ARCHIVE_MAP.md');
  const arrows = [...map.matchAll(/^\s*(\w+) -->\|[^|]+\| (\w+)/gm)]
    .map(([, from, to]) => [from, to]);
  const choices = Object.entries(pages).flatMap(([from, page]) =>
    page.choices.map(([, to]) => [from, to]));
  assert.deepEqual(arrows.sort(), choices.sort());
});
