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

test('the train story has two distinct endings and a working return path', async () => {
  const data = read('examples/last-train.json');
  const { story } = await readStoryFile(new File([data], 'last-train.json'));
  const { start, pages } = story;
  const [clue, ride, mail] = pages[start].choices.map(([, id]) => id);
  assert.notEqual(clue, start);
  assert.equal(pages[clue].choices[0][1], start);
  assert.notEqual(ride, mail);
  assert.deepEqual(pages[ride].choices, []);
  assert.deepEqual(pages[mail].choices, []);
});
