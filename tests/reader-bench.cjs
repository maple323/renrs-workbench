// node tests/reader-bench.cjs [path/to/baseline.cjs]
// Optional comparison: git show 91f1ce2:src/frontend/index.js > /tmp/baseline.cjs
// Measures the complete import of in-memory Files and the bookmark reader.
// File-picker UI, disk latency, localStorage I/O, rendering and Rust are excluded.
'use strict';

const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const current = require('../src/frontend/index.js');
const readers = { current };
if (process.argv[2]) readers.baseline = require(resolve(process.argv[2]));

const pages = {};
for (let i = 0; i < 1000; i++) {
  pages['p' + i] = {
    title: '海岸 ' + i,
    text: current.demo.pages.pier.text.repeat(8),
    choices: [['下一页', 'p' + ((i + 1) % 1000)], ['回到灯塔', 'p0']],
  };
}
const novel = { title: '海', start: 'p0', pages };
const trail = Array.from({ length: 100 }, (_, i) => 'p' + i);
const saved = JSON.stringify(trail);
const corrupt = JSON.stringify(Array(160000).fill('p0'));
const slot = value => ({ localStorage: { getItem: () => value } });

async function measure(label, iterations, run) {
  const entries = Object.entries(readers);
  const timings = Object.fromEntries(entries.map(([id]) => [id, []]));
  const expected = await run(current);
  for (const [, reader] of entries) assert.deepEqual(await run(reader), expected);
  // Alternate order and drop warmup batches. No timing thresholds in CI.
  for (let batch = -8; batch < 31; batch++) {
    for (const [id, reader] of entries.reverse()) {
      const start = performance.now();
      for (let i = 0; i < iterations; i++) await run(reader);
      if (batch >= 0) timings[id].push((performance.now() - start) / iterations);
    }
  }
  for (const [id, samples] of Object.entries(timings)) {
    samples.sort((a, b) => a - b);
    const quantiles = [7, 15, 23].map(i => samples[i].toFixed(5)).join(' / ');
    console.log(label, id, quantiles);
  }
}

async function main() {
  console.log(process.version, process.platform, process.arch, '31 batches, p25 / median / p75 ms per operation');
  for (const [story, iterations] of [[current.demo, 100], [novel, 2]]) {
    const file = new File([JSON.stringify(story)], 'story.json');
    await measure('import ' + file.size + ' B', iterations, async reader => {
      const { story, key } = await reader.readStoryFile(file);
      return { story, key };
    });
  }
  for (const [data, iterations] of [[saved, 100], [corrupt, 4]]) {
    const host = slot(data);
    await measure('resume ' + data.length + ' chars', iterations, r => r.resume(novel, 'slot', host));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
