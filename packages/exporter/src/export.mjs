import { mkdir, readFile, writeFile, realpath, copyFile } from 'node:fs/promises';
import { dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { readStoryFile } from '../../scenario/src/read.ts';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse, parseFragment, serialize } from 'parse5';

const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'";
const attr = (node, name) => node.attrs?.find((value) => value.name === name)?.value;

async function readAsset(root, name, ext) {
  if (!name?.match(/^\.\/assets\/[a-zA-Z0-9_.-]+$/) || !name.endsWith(ext)) {
    throw new Error(`Expected a local Vite asset ending in ${ext}, got: ${name}`);
  }
  const file = await realpath(resolve(root, name));
  const inside = relative(root, file);
  if (!inside || isAbsolute(inside) || inside === '..' || inside.startsWith('..' + sep)) {
    throw new Error(`Asset escapes build directory: ${name}`);
  }
  return readFile(file, 'utf8');
}

export async function exportHtml(directory, { story, license } = {}) {
  const root = await realpath(directory);
  const doc = parse(await readFile(resolve(root, 'index.html'), 'utf8'));
  let cssCount = 0;
  let scriptCount = 0;
  let head;
  let body;

  async function process(node) {
    for (const child of node.childNodes ?? []) {
      if (child.nodeName === 'head') head = child;
      if (child.nodeName === 'body') body = child;
      if (child.nodeName === 'link' || child.nodeName === 'script') {
        const isScript = child.nodeName === 'script';
        if ((isScript && attr(child, 'type') !== 'module') ||
            (!isScript && attr(child, 'rel') !== 'stylesheet')) {
          throw new Error('Unexpected script/link in the Vite HTML; offline export must be self-contained');
        }
        const name = isScript ? 'script' : 'style';
        const source = await readAsset(root, attr(child, isScript ? 'src' : 'href'), isScript ? '.js' : '.css');
        if (new RegExp('</' + name, 'i').test(source)) throw new Error(`Unsafe inline ${name} delimiter`);
        if (isScript) scriptCount++; else cssCount++;
        child.nodeName = child.tagName = name;
        child.attrs = isScript ? [{ name: 'type', value: 'module' }] : [];
        child.childNodes = [{ nodeName: '#text', value: source, parentNode: child }];
      } else {
        await process(child);
      }
    }
  }

  await process(doc);
  if (!head || scriptCount !== 1 || cssCount !== 1) {
    throw new Error(`Expected one application bundle and one stylesheet; got ${scriptCount} JS / ${cssCount} CSS`);
  }
  const [csp] = parseFragment(`<meta http-equiv="Content-Security-Policy" content="${CSP}">`).childNodes;
  csp.parentNode = head;
  const charset = head.childNodes.findIndex((child) => !!attr(child, 'charset'));
  head.childNodes.splice(charset + 1, 0, csp);
  if (story) {
    if (!body) throw new Error('Expected an offline runtime body');
    const encoded = JSON.stringify(story).replaceAll('<', '\\u003c');
    const [data] = parseFragment(`<script type="application/json" id="workbench-story">${encoded}</script>`).childNodes;
    data.parentNode = body;
    body.childNodes.push(data);
    if (license) {
      const escaped = license.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
      const [notice] = parseFragment(`<template id="story-license">${escaped}</template>`).childNodes;
      notice.parentNode = body;
      body.childNodes.push(notice);
    }
  }
  return serialize(doc);
}

const builtins = new Set(['in-a-grove', 'tell-tale-heart', 'the-intercept']);
const repo = new URL('../../../', import.meta.url);

async function writeEdition(input, output, runtime, licenseFile) {
  const builtin = typeof input === 'string' && builtins.has(input) ? input : null;
  const path = builtin ? new URL(`stories/${builtin}/story.json`, repo) : input;
  const result = await readStoryFile(path);
  if (!result.ok) throw new Error(`Invalid story:\n${result.issues.join('\n')}`);
  const sourcePath = await realpath(path);
  if (sourcePath === resolve(output)) throw new Error('Output must not overwrite the input story');
  const interceptPath = fileURLToPath(new URL('stories/the-intercept/story.json', repo));
  const notice = licenseFile ?? (sourcePath === interceptPath ? new URL('stories/the-intercept/LICENSE.txt', repo) : null);
  const html = await exportHtml(runtime, { story: result.story, license: notice ? await readFile(notice, 'utf8') : undefined });
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, html, 'utf8');
  console.log(`Offline: ${output} (${Buffer.byteLength(html)} bytes)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values, positionals } = parseArgs({
    options: { all: { type: 'boolean' }, runtime: { type: 'string', default: 'dist/runtime' }, license: { type: 'string' } },
    allowPositionals: true,
  });
  if (values.all && positionals.length === 0 && !values.license) {
    await mkdir('dist/web/offline', { recursive: true });
    for (const id of builtins) {
      const destination = `dist/offline/${id}.html`;
      await writeEdition(id, destination, values.runtime);
      await copyFile(destination, `dist/web/offline/${id}.html`);
    }
  } else if (!values.all && positionals.length === 2) {
    await writeEdition(positionals[0], positionals[1], values.runtime, values.license);
  } else {
    throw new Error('Usage: npm run export:html -- <story-id|story.json> <offline.html> [--license LICENSE.txt] | --all');
  }
}
