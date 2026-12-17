import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('./', import.meta.url)),
  base: './',
  plugins: [{
    name: 'rain-archive-license-notices',
    apply: 'build',
    async transformIndexHtml() {
      const root = new URL('../../', import.meta.url);
      const notices = await Promise.all([
        ['Rain Archive (original fork: Xphost-Tutorial/Test-iOS)', 'LICENSE'],
        ['React, React DOM and Scheduler', 'node_modules/react/LICENSE'],
      ].map(async ([label, path]) => label + '\n' + await readFile(new URL(path!, root), 'utf8')));
      const legalText = notices.join('\n\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;');
      return [{ tag: 'template', attrs: { id: 'license-notices' }, children: legalText, injectTo: 'body' }];
    },
  }],
  resolve: { dedupe: ['react', 'react-dom'] },
  build: {
    outDir: fileURLToPath(new URL('../../dist/web', import.meta.url)),
    emptyOutDir: true,
    modulePreload: false,
    target: 'es2022',
  },
});
