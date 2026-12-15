'use strict';

/**
 * Silent offscreen Electron renderer to export `assets/pelagic-cover.svg`
 * to an exact 1000x420 PNG (`assets/pelagic-cover.png`) with zero window popup.
 */
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

app.disableHardwareAcceleration();
if (app.dock) app.dock.hide();

app.whenReady().then(async () => {
  const svgPath = path.resolve(__dirname, '../assets/pelagic-cover.svg');
  const pngPath = path.resolve(__dirname, '../assets/pelagic-cover.png');
  const svgContent = fs.readFileSync(svgPath, 'utf8');

  const win = new BrowserWindow({
    width: 1000,
    height: 420,
    useContentSize: true,
    show: false,
    frame: false,
    transparent: false,
    backgroundColor: '#041125',
    webPreferences: {
      offscreen: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;width:1000px;height:420px;overflow:hidden;background:#041125;}
    svg{display:block;width:1000px;height:420px;}
  </style></head><body>${svgContent}</body></html>`;

  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  await new Promise((r) => setTimeout(r, 250));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: 1000, height: 420 });
  fs.writeFileSync(pngPath, img.toPNG());
  console.log('[render-cover] Saved', pngPath, img.getSize());
  app.quit();
});
