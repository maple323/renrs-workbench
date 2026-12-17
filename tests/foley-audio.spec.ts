import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

test('renders procedural sound, true channel isolation and a sample-accurate archive pause', async ({ page }) => {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      lib: {
        entry: fileURLToPath(new URL('../packages/foley-audio/test/verify.ts', import.meta.url)),
        formats: ['iife'],
        name: 'RainFoleyVerification',
      },
    },
  });
  const output = Array.isArray(result) ? result.flatMap((part) => part.output) : 'output' in result ? result.output : [];
  const script = output.find((part) => part.type === 'chunk' && part.isEntry);
  if (!script || script.type !== 'chunk') throw new Error('Foley verification bundle could not be generated');
  await page.addScriptTag({ content: script.code });
  const results = await page.evaluate(() =>
    (globalThis as typeof globalThis & { RainFoleyVerification: { verifyFoley(): Promise<string[]> } })
      .RainFoleyVerification.verifyFoley());
  expect(results).toHaveLength(6);
});
