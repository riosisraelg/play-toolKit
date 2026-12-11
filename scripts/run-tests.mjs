#!/usr/bin/env node
/**
 * Runs the tests of the active content folder.
 *
 * Each play keeps its own acceptance tests in <content>/tests/ because they check
 * that play's lines, songs and audio. The public sample play ships a small smoke test.
 *
 *   <content>/tests/test-e2e.mjs   main suite (needs `npm run build` first)
 *   <content>/tests/smoke.mjs      fallback when there is no e2e suite
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const sync = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'use-content.mjs')], {
  stdio: 'inherit',
});
if (sync.status !== 0) process.exit(sync.status ?? 1);

const tools = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'test-tools.mjs')], { stdio: 'inherit' });
if (tools.status !== 0) process.exit(tools.status ?? 1);

const { resolveContentDir } = await import('./use-content-dir.mjs');
const testsDir = path.join(resolveContentDir(ROOT), 'tests');
const candidates = ['test-e2e.mjs', 'smoke.mjs'].map((f) => path.join(testsDir, f));
const suite = candidates.find((f) => fs.existsSync(f));

if (!suite) {
  console.error(`[run-tests] No tests found in ${testsDir}`);
  process.exit(1);
}

console.log(`[run-tests] ${path.relative(ROOT, suite)}`);
const run = spawnSync(process.execPath, ['--experimental-strip-types', suite], {
  stdio: 'inherit',
  cwd: ROOT,
});
process.exit(run.status ?? 1);
