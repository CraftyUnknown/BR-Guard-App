import { CapacitorHttp, registerPlugin } from '@capacitor/core';
import { updateFor } from '../../shared/update.js';
import { h, toast } from './dom.js';
import { isApp } from './net.js';

const LATEST = 'https://github.com/CraftyUnknown/BR-Guard-App/releases/latest/download';
const EVERY = 6 * 3_600_000;
const Updates = registerPlugin('Updates');
let found = null; // 'pages' once downloaded, 'apk' if a new app file is needed
let loaded = null; // version waiting for the next start
let busy = false;

async function check() {
  if (busy) return;
  busy = true;
  try {
    const info = await Updates.info();
    const { status, data } = await CapacitorHttp.get({ url: `${LATEST}/android.json`, responseType: 'text', connectTimeout: 20_000, readTimeout: 20_000 });
    if (status !== 200) return;
    const latest = typeof data === 'string' ? JSON.parse(data) : data;
    const what = updateFor(info, latest);
    if (what === 'none' || latest.version === loaded) return;
    if (what === 'pages') {
      await Updates.download({ version: latest.version, sha256: latest.sha256 });
      loaded = latest.version;
    }
    found = what;
    dispatchEvent(new Event('update-found'));
  } catch (err) {
    console.warn('No update:', err.message); // offline or half published: the next check tries again
  } finally {
    busy = false;
  }
}

/** Keeps the Android app up to date. Called once the app's first screen is there. */
export function followUpdates() {
  if (!isApp) return;
  Updates.ready().catch(console.error);
  check();
  setInterval(check, EVERY);
}

/** For the start screen, where a restart disturbs nobody. */
export function updateNotice() {
  const box = h('div.update', { role: 'status' });
  const draw = () => {
    box.hidden = !found;
    if (found === 'pages') box.replaceChildren(h('span', {}, 'A new version is ready. It starts the next time you open the app.'), h('button', { onclick: () => Updates.restart().catch((err) => toast(err.message, 'bad')) }, 'Restart now'));
    if (found === 'apk') box.replaceChildren(h('span', {}, 'A new version of the app has to be installed. If Android refuses it, remove the old app first.'), h('a.button', { href: `${LATEST}/BR-Guard.apk`, target: '_blank' }, 'Download'));
  };
  draw();
  addEventListener('update-found', function show() {
    draw();
    if (!box.isConnected) removeEventListener('update-found', show);
  });
  return box;
}
