// Smoke test for the sample play: content contract + built output.
// Run after `npm run build`:  npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { PLAY } = await import(path.join(ROOT, 'src/data/playConfig.ts'));
const { GUION_ITEMS } = await import(path.join(ROOT, 'src/data/guionData.ts'));
const { GUION_TTS_MANIFEST } = await import(path.join(ROOT, 'src/data/guionTtsManifest.ts'));
const songData = await import(path.join(ROOT, 'src/data/songData.ts'));

let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`  ✓ ${name}`); };

check('play config has roles and a prompter role', () => {
  assert.ok(PLAY.roles.length > 0);
  assert.ok(PLAY.roles.some((r) => r.id === PLAY.prompterRoleId));
});
check('guion has sections and dialogue', () => {
  assert.ok(GUION_ITEMS.some((i) => i.type === 'section'));
  assert.ok(GUION_ITEMS.some((i) => i.type === 'dialogue'));
});
check('every song links to known characters (many-to-many)', () => {
  const ids = new Set(PLAY.roles.map((r) => r.id));
  for (const song of songData.SONGS) {
    assert.ok(song.characterIds.length > 0, song.id);
    for (const id of song.characterIds) assert.ok(ids.has(id), `${song.id} -> ${id}`);
  }
});
check('songsForCharacter / charactersForSong agree', () => {
  for (const song of songData.SONGS) {
    for (const id of songData.charactersForSong(song.id)) {
      assert.ok(songData.songsForCharacter(id).some((s) => s.id === song.id));
    }
  }
});
check('tts manifest scenes point to guion sections', () => {
  for (const scene of GUION_TTS_MANIFEST.scenes) {
    assert.equal(GUION_ITEMS[scene.headerGuionIdx]?.type, 'section');
  }
});
check('build output exists (index, sw, epub)', () => {
  const out = path.join(ROOT, 'out');
  assert.ok(fs.existsSync(path.join(out, 'index.html')), 'run npm run build first');
  assert.ok(fs.existsSync(path.join(out, 'sw.js')));
  assert.ok(fs.readdirSync(out).some((f) => f.endsWith('.epub')));
});

console.log(`\n${passed} smoke checks passed`);
