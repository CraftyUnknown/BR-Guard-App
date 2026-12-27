import { app, dialog } from 'electron';
import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const file = () => path.join(app.getPath('userData'), 'log.txt');

/** Keeps a small log on this computer, for when the window stays empty. It is never sent anywhere. */
export function log(...parts) {
  const line = `${new Date().toISOString()} ${parts.map(String).join(' ').slice(0, 600)}\n`;
  try {
    mkdirSync(app.getPath('userData'), { recursive: true });
    const large = (statSync(file(), { throwIfNoEntry: false })?.size ?? 0) > 200_000;
    (large ? writeFileSync : appendFileSync)(file(), line);
  } catch (err) {
    console.error(err);
  }
}

/** Brings a window back whose page has crashed, and says so if that does not help. */
export function watchHealth(win) {
  log(`Start ${app.getVersion()}, ${process.platform} ${os.release()} ${process.arch}`);
  let crashes = [];
  win.webContents.on('render-process-gone', (event, { reason, exitCode }) => {
    log(`Page gone: ${reason} (${exitCode})`);
    if (reason === 'clean-exit' || win.isDestroyed()) return;
    crashes = [...crashes.filter((at) => Date.now() - at < 60_000), Date.now()];
    if (crashes.length <= 3) return void setTimeout(() => win.isDestroyed() || win.webContents.reload(), 500);
    dialog.showErrorBox('BR Guard Desktop cannot start', `The window keeps crashing (${reason}, ${exitCode}).\n\nDetails are in\n${file()}`);
    app.quit();
  });
  win.webContents.on('did-fail-load', (event, code, text, url, main) => log(`Not loaded: ${code} ${text} ${main ? '(page)' : ''}`));
  win.webContents.on('preload-error', (event, where, err) => log(`Preload: ${err.message}`));
  win.webContents.on('console-message', ({ level, message }) => level === 'error' && log(`Page: ${message}`));
  win.on('unresponsive', () => log('Window does not respond'));
  win.on('responsive', () => log('Window responds again'));
  app.on('child-process-gone', (event, { type, reason, exitCode }) => reason !== 'clean-exit' && log(`${type} gone: ${reason} (${exitCode})`));
}
