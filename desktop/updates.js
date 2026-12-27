import { app, net } from 'electron';
import updater from 'electron-updater';

const LATEST = 'https://github.com/CraftyUnknown/BR-Guard-App/releases/latest';
const EVERY = 6 * 3_600_000;
const newer = (a, b) => a.localeCompare(b, 'en', { numeric: true }) > 0;

/**
 * Keeps the installed Windows app up to date: a new version is loaded in the background and
 * installed when the app is closed. The portable file and the Mac app cannot replace themselves, so
 * those only say that there is something new. tell({ state: 'ready' | 'manual', version }) informs the window.
 */
export function followUpdates(tell) {
  if (!app.isPackaged) return { restart() {}, page: LATEST };
  const installed = process.platform === 'win32' && !process.env.PORTABLE_EXECUTABLE_FILE;
  const { autoUpdater } = updater;
  const quiet = (err) => console.warn('No update:', err.message); // offline or half published: tried again later
  if (installed) {
    // Every release uses the same file names, so there is no older file to compare with.
    autoUpdater.disableDifferentialDownload = true;
    autoUpdater.on('error', quiet);
    autoUpdater.on('update-downloaded', ({ version }) => tell({ state: 'ready', version }));
  }
  const check = async () => {
    try {
      if (installed) return void (await autoUpdater.checkForUpdates());
      const res = await net.fetch(`${LATEST}/download/latest.yml`, { cache: 'no-store' });
      const version = res.ok && /^version: ([\d.]+)$/m.exec(await res.text())?.[1];
      if (version && newer(version, app.getVersion())) tell({ state: 'manual', version });
    } catch (err) {
      quiet(err);
    }
  };
  check();
  setInterval(check, EVERY);
  return { restart: () => installed && autoUpdater.quitAndInstall(true, true), page: LATEST };
}
