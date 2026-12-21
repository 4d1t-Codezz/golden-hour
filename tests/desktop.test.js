import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { gameFilePath } from '../desktop/gameFiles.js';
import { inviteUrl } from '../src/ui/invite.js';
import { release } from '../src/ui/release.js';

const root = resolve('game');

test('the desktop app serves files from the game folder', () => {
  assert.equal(gameFilePath(root, 'app://golden-hour/?mode=houston'), join(root, 'index.html'));
  assert.equal(gameFilePath(root, 'app://golden-hour/src/main.js'), join(root, 'src', 'main.js'));
  assert.equal(gameFilePath(root, 'app://golden-hour/assets/a%20b.glb'), join(root, 'assets', 'a b.glb'));
});

test('the desktop app never serves files outside the game folder', () => {
  for (const path of ['..%2f..%2fetc/passwd', '%2e%2e%2fgame-saves/x', '%00', '%zz']) {
    assert.equal(gameFilePath(root, `app://golden-hour/${path}`), null, path);
  }
});

test('desktop invites use the web address so friends can open them', () => {
  const invite = 'https://4d1t-codezz.github.io/golden-hour/?mode=houston&room=ABCDEF0123';
  assert.equal(inviteUrl('app://golden-hour/', 'ABCDEF0123'), invite);
});

test('web invites keep the page they were created on', () => {
  assert.equal(inviteUrl('http://localhost:5173/?debug', 'ABCDEF0123'), 'http://localhost:5173/?mode=houston&room=ABCDEF0123');
});

test('the installer version matches the release notes', () => {
  assert.equal(JSON.parse(readFileSync('package.json', 'utf8')).version, release.version);
});
