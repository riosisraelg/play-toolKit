#!/usr/bin/env node
/**
 * Export a play script to .epub.
 *
 *   npm run export-epub                         active play (content/ or content.example/)
 *   npm run export-epub -- guion.md             any play-toolKit Markdown script
 *   npm run export-epub -- --role MARINA        highlight one role's lines
 *   npm run export-epub -- --out mi-obra.epub   output file (default: <play id>.epub)
 *   npm run export-epub -- guion.md --no-songs  only the script, without song chapters
 *
 * The book has a cover, an index, one chapter per scene and one chapter per song.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createTsLoader } from './lib/load-ts.mjs';
import { markdownToGuionItems } from './lib/script-import.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const args = { _: [] };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--no-songs') args.noSongs = true;
  else if (argv[i].startsWith('--')) args[argv[i].slice(2)] = argv[++i];
  else args._.push(argv[i]);
}

// Make sure src/data holds the active play
const sync = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'use-content.mjs')], { stdio: 'inherit' });
if (sync.status !== 0) process.exit(sync.status ?? 1);

const load = createTsLoader(ROOT);
const epub = load('src/utils/epubGenerator.ts');
const { PLAY } = load('src/data/playConfig.ts');
const { GUION_ITEMS } = load('src/data/guionData.ts');

let items = GUION_ITEMS;
if (args._[0]) {
  const md = fs.readFileSync(args._[0], 'utf8');
  items = markdownToGuionItems(md);
}
const songs = args.noSongs ? [] : epub.playEpubSongs();
const role = args.role ?? PLAY.defaultRoleId;

const bytes = epub.buildPlayEpub(items, songs, role);
const out = path.resolve(args.out ?? `${args._[0] ? path.basename(args._[0], path.extname(args._[0])) : PLAY.id}.epub`);
fs.writeFileSync(out, Buffer.from(bytes));
const scenes = items.filter((i) => i.type === 'section').length;
console.log(`[export-epub] ${path.relative(process.cwd(), out)} · ${scenes} scenes · ${songs.length} songs · ${(bytes.length / 1024).toFixed(1)} KB`);
