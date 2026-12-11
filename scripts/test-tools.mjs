// Tests for the import (Word/PDF -> Markdown -> guion) and EPUB export tools.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractText, markdownToGuionItems, toMarkdown, speakersOf } from './lib/script-import.mjs';
import { createTsLoader } from './lib/load-ts.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'scripts', 'fixtures');
const expected = fs.readFileSync(path.join(FIX, 'obra.expected.md'), 'utf8');
const opts = { title: 'La Linterna del Faro' };

let passed = 0;
const check = async (name, fn) => { await fn(); passed += 1; console.log(`  ✓ ${name}`); };

await check('Word (.docx) -> clean Markdown', async () => {
  assert.equal(toMarkdown(await extractText(path.join(FIX, 'obra.docx')), opts), expected);
});
await check('PDF -> same clean Markdown', async () => {
  assert.equal(toMarkdown(await extractText(path.join(FIX, 'obra.pdf')), opts), expected);
});
await check('Plain text -> same clean Markdown', async () => {
  assert.equal(toMarkdown(await extractText(path.join(FIX, 'obra.txt')), opts), expected);
});
await check('Markdown -> guion items', async () => {
  const items = markdownToGuionItems(expected);
  assert.deepEqual(items.map((i) => i.type), ['section', 'stage', 'dialogue', 'dialogue', 'dialogue', 'section', 'poem', 'stage', 'fin']);
  assert.deepEqual(speakersOf(items).map((s) => s.id), ['MARINA', 'ABUELO', 'TOMÁS']);
  assert.equal(items.find((i) => i.type === 'poem').lines.length, 4);
});
await check('EPUB export has one chapter per scene and per song', async () => {
  const load = createTsLoader(ROOT);
  const epub = load('src/utils/epubGenerator.ts');
  const songs = [{ title: 'Uno', lyrics: [] }, { title: 'Dos', lyrics: [] }];
  const bytes = Buffer.from(epub.buildPlayEpub(markdownToGuionItems(expected), songs, 'MARINA'));
  const text = bytes.toString('latin1');
  assert.ok(text.startsWith('PK'), 'zip');
  assert.ok(text.includes('mimetypeapplication/epub+zip'));
  for (const f of ['OEBPS/scene-00.xhtml', 'OEBPS/scene-01.xhtml', 'OEBPS/cancion.xhtml', 'OEBPS/cancion-2.xhtml']) {
    assert.ok(text.includes(f), f);
  }
});

console.log(`\n${passed} tool checks passed`);
