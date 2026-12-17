import { parseArgs } from 'node:util';
import { readStoryFile } from './read.ts';

const builtins = ['in-a-grove', 'tell-tale-heart', 'the-intercept'];

async function main() {
  const { values, positionals } = parseArgs({
    options: { help: { type: 'boolean', short: 'h' }, json: { type: 'boolean' } },
    allowPositionals: true,
  });
  if (values.help) {
    console.log('Usage: npm run validate -- [story.json ...] [--json]\nOmit paths to check all built-in samples.');
    return;
  }
  const paths = positionals.length ? positionals : builtins.map((id) => new URL(`../../../stories/${id}/story.json`, import.meta.url));
  const results = [];
  for (const path of paths) {
    const result = await readStoryFile(path);
    if (!result.ok) {
      process.exitCode = 1;
      results.push({ path: String(path), issues: result.issues });
      if (!values.json) for (const issue of result.issues) console.error(`- ${path}: ${issue}`);
      continue;
    }
    const { summary, story } = result;
    results.push({ id: story.id, ...summary });
    if (!values.json) {
      console.log(`✓ ${story.id}: ${summary.nodes} nodes · ${summary.edges} choices · ${summary.states} reachable play states`);
      console.log(`  ${summary.endings.length} reachable endings: ${summary.endings.join(', ')}`);
    }
  }
  if (values.json) console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, 2));
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
