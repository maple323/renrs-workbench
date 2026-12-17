import { open } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { validateStory } from './graph.ts';

const MAX_INPUT_BYTES = 2 * 1024 * 1024;
const defaultFile = fileURLToPath(new URL('../../../stories/rain-archive-v2/story.json', import.meta.url));

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      help: { type: 'boolean', short: 'h' },
      'rain-archive-v2': { type: 'boolean' },
      json: { type: 'boolean' },
    },
    allowPositionals: true,
  });
  if (values.help) {
    console.log('Usage: validate-story [story.json] [--rain-archive-v2] [--json]');
    return;
  }
  if (positionals.length > 1) throw new Error('Provide at most one story file');
  const file = await open(positionals[0] ?? defaultFile, 'r');
  let content: string;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_INPUT_BYTES) throw new Error('Expected a story JSON file no larger than 2 MiB');
    content = await file.readFile('utf8');
    if (Buffer.byteLength(content, 'utf8') > MAX_INPUT_BYTES) throw new Error('Story exceeded 2 MiB');
  } finally {
    await file.close();
  }
  const result = validateStory(JSON.parse(content.replace(/^\uFEFF/, '')), values['rain-archive-v2'] ? { rainArchiveV2: true } : {});
  if (!result.ok) {
    process.exitCode = 1;
    if (values.json) console.log(JSON.stringify(result, null, 2));
    else for (const issue of result.issues) console.error(`- ${issue}`);
    return;
  }
  const { summary } = result;
  if (values.json) console.log(JSON.stringify(summary, null, 2));
  else {
    console.log(`✓ ${summary.nodes} nodes · ${summary.edges} choices · ${summary.states} reachable play states`);
    console.log(`✓ ${summary.endings.length} reachable endings: ${summary.endings.join(', ')}`);
    console.log(`✓ ${summary.clues.length} obtainable clues: ${summary.clues.join(', ')}`);
    console.log('✓ No broken links, unreachable nodes, or no-exit loops.');
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
