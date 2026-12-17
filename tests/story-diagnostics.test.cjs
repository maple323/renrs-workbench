'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { diagnose } = require('../scripts/check-story.cjs');

const page = (...targets) => ({ title: '标题', text: '正文', choices: targets.map(id => ['选项', id]) });

test('reports unreachable passages and closed cycles without rejecting a loop with an exit', () => {
  const story = {
    title: '检查',
    start: 'start',
    pages: {
      start: page('start', 'loop', 'end'),
      loop: page('locked'),
      locked: page('loop'),
      end: page(),
      unused: page(),
    },
  };
  assert.deepEqual(diagnose(story), {
    pages: 5, choices: 5, endings: ['end'], unreachable: ['unused'], noEndingPath: ['loop', 'locked'],
  });
  story.pages.start = page('missing');
  assert.throws(() => diagnose(story), /已有页面 ID/);
});

test('diagnoses the maximum-size story without recursive traversal', () => {
  const pages = Object.create(null);
  for (let i = 0; i < 1000; i++) pages[`p${i}`] = i < 999 ? page(`p${i + 1}`) : page();
  assert.deepEqual(diagnose({ title: '检查', start: 'p0', pages }), {
    pages: 1000, choices: 999, endings: ['p999'], unreachable: [], noEndingPath: [],
  });
});
