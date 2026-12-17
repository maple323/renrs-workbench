import { open } from 'node:fs/promises';
import { validateStory } from './graph.ts';

export async function readStoryFile(path: string | URL, options?: Parameters<typeof validateStory>[1]) {
  const max = 2 * 1024 * 1024;
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > max) throw new Error('Expected a story JSON file no larger than 2 MiB');
    // Bound the read even if the input grows after stat().
    const buffer = Buffer.alloc(max + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset > max) throw new Error('Story exceeded 2 MiB');
    return validateStory(JSON.parse(buffer.toString('utf8', 0, offset).replace(/^\uFEFF/, '')), options);
  } finally {
    await file.close();
  }
}
