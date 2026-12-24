// Desktop shell: serves the static build from disk and shows it in its own window.
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, Menu, app, ipcMain, net, protocol, session, shell, systemPreferences } from 'electron';
import { gameFilePath } from './gameFiles.js';
import { MUSIC_APPS, createMusicApps } from './musicApps.js';

const GAME_URL = 'app://golden-hour/';
const GAME_ROOT = app.isPackaged ? join(process.resourcesPath, 'game') : join(import.meta.dirname, '..', 'dist');
// A music app that does not answer must not keep the game from quitting.
const RELEASE_TIMEOUT_MS = 3000;
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);

let gameWindow;

// A real origin rather than file://, which blocks ES modules and does not keep saves reliably.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);
// Laptops with two GPUs otherwise start on the slower integrated one.
app.commandLine.appendSwitch('force_high_performance_gpu');

function openInBrowser(url) {
  if (new URL(url).protocol === 'https:') shell.openExternal(url);
}

function toggleFullScreen() {
  gameWindow.setFullScreen(!gameWindow.isFullScreen());
}

// No reload or close-tab shortcuts: their keys sit next to the driving controls.
function installMenu() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { label: 'View', submenu: [{ role: 'togglefullscreen' }] },
    ]),
  );
}

function createWindow() {
  gameWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: '#0b0d12',
    title: 'Golden Hour',
    webPreferences: { preload: join(import.meta.dirname, 'preload.cjs') },
  });
  const { webContents } = gameWindow;
  webContents.setWindowOpenHandler(({ url }) => {
    openInBrowser(url);
    return { action: 'deny' };
  });
  webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(GAME_URL)) return;
    event.preventDefault();
    openInBrowser(url);
  });
  webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'F11') return;
    event.preventDefault();
    toggleFullScreen();
  });
  gameWindow.loadURL(GAME_URL);
}

/** The volumes the game has borrowed from the music apps, on disk in case it cannot give them back. */
function volumeMemory() {
  const file = join(app.getPath('userData'), 'music-volumes.json');
  return {
    load() {
      try {
        return JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        return {}; // The first time.
      }
    },
    save: (held) => writeFileSync(file, JSON.stringify(held)),
  };
}

/** Lets the game page show and control the player's own music app (macOS only). */
function connectMusicApps() {
  const send = createMusicApps(undefined, volumeMemory());
  const fromGame = (handler) => (event, ...args) => {
    if (!event.senderFrame?.url.startsWith(GAME_URL)) throw new Error('Not the game page');
    return handler(...args);
  };
  ipcMain.handle('music:send', fromGame(send));
  ipcMain.handle('music:open', fromGame((key) => {
    // In the background, so the game keeps the screen.
    if (Object.hasOwn(MUSIC_APPS, key)) execFile('/usr/bin/open', ['-g', '-b', MUSIC_APPS[key].id]);
  }));
  for (const [key, { event }] of Object.entries(MUSIC_APPS)) {
    systemPreferences.subscribeNotification(event, () => {
      // There is none yet at the start, and none any more while the game quits.
      if (gameWindow && !gameWindow.isDestroyed()) gameWindow.webContents.send('music:changed', key);
    });
  }
  // The game quits once the music apps have their own volume back.
  app.once('will-quit', (event) => {
    event.preventDefault();
    const released = Promise.all(Object.keys(MUSIC_APPS).map((key) => send(key, 'release')));
    Promise.race([released, new Promise((resolve) => setTimeout(resolve, RELEASE_TIMEOUT_MS))]).finally(() => app.quit());
  });
}

function start() {
  protocol.handle('app', (request) => {
    const file = gameFilePath(GAME_ROOT, request.url);
    if (!file) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).href).catch(() => new Response('Not found', { status: 404 }));
  });
  session.defaultSession.setPermissionRequestHandler((_contents, permission, allow) =>
    allow(ALLOWED_PERMISSIONS.has(permission)),
  );
  installMenu();
  if (process.platform === 'darwin') connectMusicApps();
  createWindow();
}

// A second copy would fight over the same saved settings, so focus the open one instead.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (gameWindow.isMinimized()) gameWindow.restore();
    gameWindow.focus();
  });
  app.on('window-all-closed', () => app.quit());
  // Not a top-level await: Electron only becomes ready once this module has finished evaluating.
  app.whenReady().then(start);
}
