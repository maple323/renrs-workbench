const assert = require('node:assert/strict');
const test = require('node:test');
const { File } = require('node:buffer');
const {
  demo, validateStory, readStoryFile, resume, save, historyLimit, inspectPackage,
} = require('../src/frontend/index.js');

test('built-in sample is valid, including its two return paths', () => {
  const { pages, start } = validateStory(demo);
  assert.deepEqual(pages[start].choices.map(([, id]) => id), ['tower', 'boat']);
  assert.equal(pages.tower.choices[0][1], start);
  assert.equal(pages.boat.choices[0][1], start);
});

test('allows endings, Unicode page names and explicit loops', () => {
  const story = {
    title: '测试', start: '家',
    pages: {
      家: { title: '出发', text: '去哪儿？', choices: [['继续想', '家'], ['上山', '山']] },
      山: { title: '抵达', text: '到了。', choices: [] },
    },
  };
  assert.equal(validateStory(story), story);
});

test('rejects invalid pages and references anywhere, including inherited targets', () => {
  for (const invalid of [null, 4, { title: ' ' }, { title: 't', pages: [] },
    { ...demo, start: 'missing' }, { ...demo, start: 'toString' }]) {
    assert.throws(() => validateStory(invalid));
  }
  for (const invalid of [
    { title: ' ' }, { text: 1 }, { text: 'a'.repeat(12001) },
    { choices: 'abc' }, { choices: [['go']] }, { choices: [['', 'pier']] },
    { choices: [['a'.repeat(161), 'pier']] }, { choices: Array(13).fill(['go', 'pier']) },
    { choices: [['go', 'absent']] }, { choices: [['go', '__proto__']] },
    { choices: [['go', 'constructor']] }, { choices: [['go', ['pier']]] },
  ]) {
    const pages = { ...demo.pages, unused: { ...demo.pages.boat, ...invalid } };
    assert.throws(() => validateStory({ ...demo, pages }), /unused/);
  }
  const pages = Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [i, demo.pages.boat]));
  assert.throws(() => validateStory({ ...demo, start: '0', pages }), /1000/);
});

test('same content resumes independently of filename; edits use a different bookmark', async () => {
  const input = JSON.stringify(demo);
  const original = await readStoryFile(new File([input], 'old.JSON'));
  const renamed = await readStoryFile(new File([input], 'new.json'));
  const edited = await readStoryFile(new File([input.replace('来信', '回信')], 'old.JSON'));
  assert.deepEqual(original.story, demo);
  assert.equal(original.key, renamed.key);
  assert.notEqual(original.key, edited.key);
  assert.doesNotMatch(original.key, /old|来信/);
});

test('file size, encoding, extension and JSON checks happen before playback', async () => {
  const body = JSON.stringify(demo);
  const exact = body + ' '.repeat(1024 * 1024 - Buffer.byteLength(body));
  assert.deepEqual((await readStoryFile(new File([exact], 'limit.json'))).story, demo);
  await assert.rejects(readStoryFile({ name: 'huge.json', size: 1048577 }), /1 MiB/);
  await assert.rejects(readStoryFile(new File(['{}'], 'book.rrs')), /\.json/);
  await assert.rejects(readStoryFile(new File([Uint8Array.of(255)], 'bad.json')), /UTF-8/);
  await assert.rejects(readStoryFile(new File(['{'], 'bad.json')), /JSON/);
  await assert.rejects(readStoryFile(new File(['{}'], 'bad.json')), /title/);
});

test('invalid, oversized or disconnected saves reset safely, without deleting progress', () => {
  const read = raw => resume(demo, 'slot', { localStorage: { getItem: () => raw } });
  const longValidLoop = Array.from({ length: historyLimit + 1 }, (_, i) => i % 2 ? 'tower' : 'pier');
  for (const raw of [null, '{', '[]', '"pier"', '["pier","missing"]', '["constructor"]',
    '["pier","tower","boat"]', JSON.stringify(longValidLoop)]) {
    assert.deepEqual(read(raw), ['pier']);
  }
  assert.deepEqual(read('["pier","tower"]'), ['pier', 'tower']);
});

test('storage failures never prevent reading or pretend to save', () => {
  const denied = { get localStorage() { throw new Error('blocked'); } };
  assert.deepEqual(resume(demo, 'slot', denied), ['pier']);
  assert.equal(save('slot', ['pier'], denied), false);
  assert.equal(save('slot', ['pier'], { localStorage: { setItem() { throw new Error('quota'); } } }), false);
  const host = { localStorage: { setItem(key, value) { this[key] = value; }, getItem(key) { return this[key]; } } };
  assert.equal(save('slot', ['pier', 'boat'], host), true);
  assert.deepEqual(resume(demo, 'slot', host), ['pier', 'boat']);
  assert.deepEqual(resume(demo, 'other', host), ['pier']);
});

test('inspector displays a verified package name and count, not a stale or malformed success', async t => {
  const name = '示例.rrs';
  const valid = { name, format: 'legacy-rrs', entryCount: 3 };
  let response;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, './api/init_backend');
    assert.equal(init.body, name);
    assert.equal(init.method, 'POST');
    return response;
  });
  response = Response.json(valid);
  assert.match(await inspectPackage(name), /示例\.rrs.*3 项资源/);
  for (const result of [null, {}, { ...valid, name: 'old.rrs' }, { ...valid, format: 'other' },
    { ...valid, entryCount: -1 }, { ...valid, entryCount: 3.5 }]) {
    response = Response.json(result);
    assert.match(await inspectPackage(name), /无效/);
  }
  response = Response.json({ error: '正在检查其他游戏包。' }, { status: 409 });
  assert.equal(await inspectPackage(name), '正在检查其他游戏包。');
});
