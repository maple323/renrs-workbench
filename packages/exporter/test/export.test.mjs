import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportHtml } from '../src/export.mjs';

async function fixture(t, { script = './assets/main.js', js = 'document.title = "rain"', extra = '' } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'rain-export-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'assets'));
  await Promise.all([
    writeFile(join(root, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><title>雨</title><script type="module" src="${script}"></script><link rel="stylesheet" href="./assets/main.css">${extra}</head><body></body></html>`),
    writeFile(join(root, 'assets/main.js'), js),
    writeFile(join(root, 'assets/main.css'), 'body { color: #EAE3D2; }'),
  ]);
  return root;
}

test('offline HTML inlines production JS and CSS under a no-network CSP', async (t) => {
  const result = await exportHtml(await fixture(t));
  assert.match(result, /<meta charset="utf-8"><meta http-equiv="Content-Security-Policy"/);
  assert.match(result, /connect-src 'none'/);
  assert.match(result, /<script type="module">document.title = "rain"<\/script>/);
  assert.match(result, /<style>body \{ color: #EAE3D2; \}<\/style>/);
  assert.doesNotMatch(result, /(?:src|href)="[^"]+"/);
});

test('refuses external and traversing paths, unexpected JS, and inline end tags', async (t) => {
  for (const script of ['https://external.invalid/run.js', './assets/../../outside.js']) {
    await assert.rejects(exportHtml(await fixture(t, { script })), /Expected a local/);
  }
  await assert.rejects(exportHtml(await fixture(t, { extra: '<script>1</script>' })), /Unexpected script/);
  await assert.rejects(exportHtml(await fixture(t, { js: 'console.log("</SCRIPT>")' })), /Unsafe inline/);
});

test('refuses symlinked assets outside dist', { skip: process.platform === 'win32' }, async (t) => {
  const root = await fixture(t, { script: './assets/link.js' });
  const outside = await mkdtemp(join(tmpdir(), 'rain-export-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const target = join(outside, 'outside.js');
  await writeFile(target, 'console.log(42)');
  await symlink(target, join(root, 'assets/link.js'));
  await assert.rejects(exportHtml(root), /escapes build directory/);
});

test('embeds hostile-looking story text only as inert JSON and preserves a source license', async (t) => {
  const story = { text: '</script><p>literal “text”</p>' };
  const result = await exportHtml(await fixture(t), { story, license: 'MIT <inkle> & authors' });
  const data = /<script type="application\/json" id="workbench-story">([^<]*)<\/script>/.exec(result);
  assert.deepEqual(JSON.parse(data[1]), story);
  assert.match(result, /<template id="story-license">MIT &lt;inkle&gt; &amp; authors<\/template>/);
});
