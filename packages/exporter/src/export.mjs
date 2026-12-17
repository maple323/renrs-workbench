import { mkdir, readFile, writeFile, realpath } from 'node:fs/promises';
import { dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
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

export async function exportHtml(directory) {
  const root = await realpath(directory);
  const doc = parse(await readFile(resolve(root, 'index.html'), 'utf8'));
  let cssCount = 0;
  let scriptCount = 0;
  let head;

  async function process(node) {
    for (const child of node.childNodes ?? []) {
      if (child.nodeName === 'head') head = child;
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
  return serialize(doc);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Usage: node export.mjs <vite-output-dir> <offline.html>');
  const html = await exportHtml(input);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, html, 'utf8');
  console.log(`Offline: ${output} (${Buffer.byteLength(html)} bytes)`);
}
