// Desktop shell: serves the static build from disk and shows it in its own window.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, Menu, app, net, protocol, session, shell } from 'electron';
import { gameFilePath } from './gameFiles.js';

const GAME_URL = 'app://golden-hour/';
const GAME_ROOT = app.isPackaged ? join(process.resourcesPath, 'game') : join(import.meta.dirname, '..', 'dist');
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
