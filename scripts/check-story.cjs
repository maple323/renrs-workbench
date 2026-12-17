'use strict';

const fs = require('node:fs');
const { validateStory } = require('../src/frontend/index.js');

// Walk each reachable page once; separately walk backwards from all endings.
function diagnose(story) {
  validateStory(story);
  const ids = Object.keys(story.pages);
  const reverse = new Map(ids.map(id => [id, []]));
  const endings = [];
  let choices = 0;
  for (const id of ids) {
    const edges = story.pages[id].choices;
    if (!edges.length) endings.push(id);
    for (const [, target] of edges) reverse.get(target).push(id);
    choices += edges.length;
  }
  function walk(starts, next) {
    const seen = new Set(starts);
    const queue = [...starts];
    for (let i = 0; i < queue.length; i++) {
      for (const id of next(queue[i])) {
        if (seen.has(id)) continue;
        seen.add(id);
        queue.push(id);
      }
    }
    return seen;
  }
  const reachable = walk([story.start], id => story.pages[id].choices.map(([, target]) => target));
  const canFinish = walk(endings, id => reverse.get(id));
  return {
    pages: ids.length,
    choices,
    endings: endings.filter(id => reachable.has(id)),
    unreachable: ids.filter(id => !reachable.has(id)),
    noEndingPath: ids.filter(id => reachable.has(id) && !canFinish.has(id)),
  };
}

if (require.main === module) {
  try {
    const file = process.argv[2];
    if (!file || process.argv.length !== 3) throw new Error('用法：node scripts/check-story.cjs <剧本.json>');
    if (!fs.statSync(file).isFile()) throw new Error('请选择普通的剧本文件。');
    const limit = 1024 * 1024;
    const data = Buffer.alloc(limit + 1);
    const fd = fs.openSync(file, 'r');
    let count = 0;
    try {
      if (!fs.fstatSync(fd).isFile()) throw new Error('请选择普通的剧本文件。');
      while (count < data.length) {
        const read = fs.readSync(fd, data, count, data.length - count);
        if (!read) break;
        count += read;
      }
    } finally {
      fs.closeSync(fd);
    }
    if (count > limit) throw new Error('剧本文件不能超过 1 MiB。');
    const story = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, count)));
    const result = diagnose(story);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { diagnose };
