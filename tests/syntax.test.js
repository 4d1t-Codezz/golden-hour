import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// main.js needs a browser, so no other test loads it; a typo there would ship a blank page.
test('the browser entry points parse', () => {
  const source = fileURLToPath(new URL('../src/', import.meta.url));
  const entries = readdirSync(source).filter((name) => name.endsWith('.js'));
  assert.ok(entries.includes('main.js'));
  for (const name of entries) execFileSync(process.execPath, ['--check', source + name], { stdio: 'pipe' });
});
