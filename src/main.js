'use strict';

/**
 * Electron main process for PELAGIC.
 *
 * Security & privacy design (aligned with Presage SmartSpectra Electron guidelines):
 *   - contextIsolation: true, sandbox: true, nodeIntegration: false
 *   - Uses official `@smartspectra/node-sdk/preload` + `bindSmartSpectraIpc(win)`
 *   - Grants ONLY video-only camera permission and ONLY to our local bundled `file://` page
 *   - Blocks popups and external navigation
 *   - Never records or persists raw camera frames or biometric measurements to disk
 */

const path = require('path');
const { app, BrowserWindow, session } = require('electron');

// In packaged builds, point the native binding resolver at unpacked extraResources
if (app.isPackaged && !process.env.SMARTSPECTRA_CAPI_PATH) {
  const LIB = {
    darwin: 'libsmartspectra_capi.dylib',
    win32: 'smartspectra_capi.dll',
    linux: 'libsmartspectra_capi.so',
  }[process.platform];
  if (LIB) {
    process.env.SMARTSPECTRA_CAPI_PATH = path.join(process.resourcesPath, 'smartspectra', LIB);
  }
}

const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');

const DIAGNOSTICS = process.env.SMARTSPECTRA_DIAGNOSTICS === '1';

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#030a16',
    title: 'PELAGIC — Presage SmartSpectra Abyssal Dive',
    webPreferences: {
      preload: require.resolve('@smartspectra/node-sdk/preload'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  bindSmartSpectraIpc(win);

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  win.loadFile(path.join(__dirname, '..', 'index.html'));

  if (DIAGNOSTICS) {
    win.webContents.openDevTools({ mode: 'detach' });
  }
}

app.whenReady().then(() => {
  // Video-only camera grant strictly scoped to our local bundled file:// UI.
  // The renderer NEVER calls getUserMedia or sdk.start() until the user
  // explicitly completes the in-app Informed Consent gate.
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
    const mediaTypes = (details && details.mediaTypes) || [];
    const cameraOnly = mediaTypes.length === 1 && mediaTypes[0] === 'video';
    callback(permission === 'media' && cameraOnly && url.startsWith('file://'));
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
