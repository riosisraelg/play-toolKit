#!/usr/bin/env node
/**
 * Activates one play's content before dev, build or test.
 *
 * play-toolKit is the app shell. The play itself (script, songs, audio, icons)
 * lives in a content folder that is NOT part of the public repo:
 *
 *   content/          your real play (git-ignored, private)
 *   content.example/  a tiny sample play (public, used when content/ is missing)
 *
 * Pick another folder with PLAY_CONTENT_DIR=/path/to/content.
 *
 * It copies:
 *   <content>/data/*.ts   -> src/data/      (guionData, guionTtsManifest, songs, playConfig)
 *   <content>/public/**   -> public/        (audio, tts, icons, manifest, favicon)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveContentDir } from './use-content-dir.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REQUIRED_DATA = ['guionData.ts', 'guionTtsManifest.ts', 'songs.ts', 'playConfig.ts'];

function copyTree(src, dest) {
  if (!fs.existsSync(src)) return 0;
  let count = 0;
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === '.DS_Store') continue;
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      count += copyTree(from, to);
    } else {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      count += 1;
    }
  }
  return count;
}

const contentDir = resolveContentDir(ROOT);
const dataDir = path.join(contentDir, 'data');
const missing = REQUIRED_DATA.filter((f) => !fs.existsSync(path.join(dataDir, f)));
if (missing.length) {
  console.error(`[use-content] ${contentDir} is missing data files: ${missing.join(', ')}`);
  process.exit(1);
}

const dataCount = copyTree(dataDir, path.join(ROOT, 'src', 'data'));
const publicCount = copyTree(path.join(contentDir, 'public'), path.join(ROOT, 'public'));
console.log(
  `[use-content] ${path.relative(ROOT, contentDir) || contentDir}: ${dataCount} data files, ${publicCount} public files`
);
