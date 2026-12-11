import fs from 'node:fs';
import path from 'node:path';

/** Folder of the active play: $PLAY_CONTENT_DIR, else content/, else content.example/. */
export function resolveContentDir(root) {
  if (process.env.PLAY_CONTENT_DIR) return path.resolve(process.env.PLAY_CONTENT_DIR);
  const real = path.join(root, 'content');
  if (fs.existsSync(path.join(real, 'data', 'playConfig.ts'))) return real;
  return path.join(root, 'content.example');
}
