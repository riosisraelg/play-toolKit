#!/usr/bin/env node
/**
 * Import a play script from Word (.docx) or PDF into play-toolKit.
 *
 *   npm run import-script -- <file.docx|file.pdf|file.md> [options]
 *
 * Options:
 *   --title "Name"      play title for the Markdown heading
 *   --out <file.md>     clean Markdown output   (default: content/guion.md)
 *   --data <file.ts>    guionData.ts output     (default: content/data/guionData.ts)
 *   --md-only           only write the Markdown (review it, then run again with the .md)
 *
 * Steps: extract text -> clean into Markdown -> parse into GuionItem[] -> write guionData.ts.
 * It also prints the speakers it found, ready to paste into content/data/playConfig.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  extractText,
  guionDataSource,
  markdownToGuionItems,
  roleSpecsFor,
  speakersOf,
  toMarkdown,
} from './lib/script-import.mjs';

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--md-only') args.mdOnly = true;
    else if (a.startsWith('--')) args[a.slice(2)] = argv[++i];
    else args._.push(a);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const input = args._[0];
if (!input || !fs.existsSync(input)) {
  console.error('Usage: npm run import-script -- <file.docx|file.pdf|file.md> [--title "Name"] [--out content/guion.md] [--data content/data/guionData.ts] [--md-only]');
  process.exit(1);
}

const isMarkdown = path.extname(input).toLowerCase() === '.md';
let markdown;
if (isMarkdown) {
  markdown = fs.readFileSync(input, 'utf8');
} else {
  const raw = await extractText(input);
  markdown = toMarkdown(raw, { title: args.title });
  const outMd = path.resolve(args.out ?? 'content/guion.md');
  fs.mkdirSync(path.dirname(outMd), { recursive: true });
  fs.writeFileSync(outMd, markdown);
  console.log(`[import-script] Markdown -> ${path.relative(process.cwd(), outMd)}`);
  if (args.mdOnly) process.exit(0);
}

const items = markdownToGuionItems(markdown);
const outData = path.resolve(args.data ?? 'content/data/guionData.ts');
fs.mkdirSync(path.dirname(outData), { recursive: true });
fs.writeFileSync(outData, guionDataSource(items, path.basename(input)));

const count = (t) => items.filter((i) => i.type === t).length;
console.log(`[import-script] guionData -> ${path.relative(process.cwd(), outData)}`);
console.log(
  `  ${count('section')} scenes · ${count('dialogue')} dialogue · ${count('poem')} verse · ${count('stage')} stage directions`
);
console.log('  Speakers (lines):', speakersOf(items).map((s) => `${s.id} (${s.lines})`).join(', ') || 'none');
console.log('\nRole list for content/data/playConfig.ts (check names and voices):');
console.log(JSON.stringify(roleSpecsFor(items), null, 2));
