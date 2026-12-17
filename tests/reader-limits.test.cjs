'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { readStoryFile, readFeaturedStory, resume, validateStory, historyLimit } = require('../src/frontend/index.js');

const original = Buffer.from('\uFEFF{"title":"雨🌦","start":"a","pages":{"a":{"title":"小雨","text":"停。","choices":[]}}}\r\n');

test('v1 bookmark, byte-exact export and offline featured import agree including BOM and CRLF', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('offline'); });
  const local = await readStoryFile(new File([original], 'changed-name.json'));
  assert.equal(local.key, 'renrs:story:v1:98:1994099020'); // 91f1ce2
  assert.deepEqual(Buffer.from(local.bytes), original);
  assert.deepEqual(await readFeaturedStory({ textContent: original.toString('base64') }), local);
  assert.equal(fetch.mock.callCount(), 0);
});

test('served featured story uses the file reader and refuses failed or invalid responses', async t => {
  const { signal } = new AbortController();
  let response = new Response(original);
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, './featured-story.json');
    assert.equal(init.signal, signal);
    assert.equal(init.redirect, 'error');
    return response;
  });
  const local = await readStoryFile(new File([original], 'local.json'));
  assert.deepEqual(await readFeaturedStory(null, signal), local);
  response = new Response(original, { status: 404 });
  await assert.rejects(readFeaturedStory(null, signal), /无法加载/);
  response = new Response(original, { headers: { 'Content-Length': '1048577' } });
  await assert.rejects(readFeaturedStory(null, signal), /无法加载/);
  response = new Response('{}');
  await assert.rejects(readFeaturedStory(null, signal), /title/);
  response = new Response(new Uint8Array(1048577));
  await assert.rejects(readFeaturedStory(null, signal), /1 MiB/);
});

test('a full v1 bookmark made entirely of escaped IDs still fits', () => {
  const id = '\0'.repeat(64);
  const story = validateStory({
    title: 'T', start: id, pages: { [id]: { title: 'A', text: 'B', choices: [['C', id]] } },
  });
  const trail = Array(historyLimit).fill(id);
  const host = { localStorage: { getItem: () => JSON.stringify(trail) } };
  assert.deepEqual(resume(story, 'slot', host), trail);
});

test('oversized corrupt bookmarks are rejected before allocating a parsed array', t => {
  const raw = JSON.stringify(Array(50000).fill('a'));
  const host = { localStorage: { getItem: () => raw } };
  const parse = t.mock.method(JSON, 'parse');
  const result = resume({ start: 'a' }, 'slot', host);
  assert.equal(parse.mock.callCount(), 0);
  assert.deepEqual(result, ['a']);
});
