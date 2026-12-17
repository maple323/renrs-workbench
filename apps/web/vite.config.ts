import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  root: fileURLToPath(new URL('./', import.meta.url)),
  base: './',
  plugins: [{
    name: 'workbench-story-catalog',
    resolveId(id) {
      if (id === 'virtual:story-catalog') {
        return fileURLToPath(new URL(mode === 'offline' ? './src/offline-builtins.ts' : './src/builtins.ts', import.meta.url));
      }
    },
  }, {
    name: 'workbench-license-notices',
    apply: 'build',
    async transformIndexHtml() {
      const root = new URL('../../', import.meta.url);
      const notices = await Promise.all([
        ['Ren’Rs Workbench (original fork: Xphost-Tutorial/Test-iOS)', 'LICENSE'],
        ...(mode === 'offline' ? [] : [['The Intercept', 'stories/the-intercept/LICENSE.txt']]),
        ['React, React DOM and Scheduler', 'node_modules/react/LICENSE'],
      ].map(async ([label, path]) => label + '\n' + await readFile(new URL(path!, root), 'utf8')));
      const legalText = notices.join('\n\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;');
      return [{ tag: 'template', attrs: { id: 'license-notices' }, children: legalText, injectTo: 'body' }];
    },
  }],
  resolve: { dedupe: ['react', 'react-dom'] },
  build: {
    outDir: fileURLToPath(new URL(mode === 'offline' ? '../../dist/runtime' : '../../dist/web', import.meta.url)),
    emptyOutDir: true,
    modulePreload: false,
    target: 'es2022',
  },
}));
