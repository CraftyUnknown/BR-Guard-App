import { BrowserWindow, app, desktopCapturer, globalShortcut, ipcMain, net, protocol, screen, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { watchHealth } from './health.js';
import { SignalKeys } from './build/signal.js';
import { followUpdates } from './updates.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UI = path.join(HERE, 'build');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// A real origin instead of file:// so the page can load its text reader and use storage.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// Nothing here needs the graphics card, and with some drivers the window stays black.
app.disableHardwareAcceleration();

let win = null;
let armed = false; // clicks are refused here, not only in the window, unless switched on

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});
app.on('window-all-closed', () => app.quit());

const findDisplay = (id) => screen.getAllDisplays().find((d) => String(d.id) === String(id)) ?? screen.getPrimaryDisplay();

/** Our own pages only. */
function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!event.senderFrame?.url.startsWith('app://ui/')) throw new Error('Refused');
    return fn(...args);
  });
}

handle('screens', () =>
  screen.getAllDisplays().map((d, i) => ({
    id: String(d.id),
    label: `Screen ${i + 1} (${Math.round(d.size.width * d.scaleFactor)} × ${Math.round(d.size.height * d.scaleFactor)})`,
  })),
);

handle('capture', async (id) => {
  const display = findDisplay(id);
  const thumbnailSize = {
    width: Math.round(display.size.width * display.scaleFactor),
    height: Math.round(display.size.height * display.scaleFactor),
  };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
  const source = sources.find((s) => s.display_id === String(display.id)) ?? (sources.length === 1 ? sources[0] : null);
  if (!source || source.thumbnail.isEmpty()) throw new Error('The screen could not be captured. Check the screen recording permission.');
  const { width, height } = source.thumbnail.getSize();
  // Where this window sits in the picture, so its own text is not mistaken for a ticket.
  const own = win.getBounds();
  const [kx, ky] = [width / display.bounds.width, height / display.bounds.height];
  const mask = win.isVisible() && !win.isMinimized()
    ? { x: (own.x - display.bounds.x) * kx, y: (own.y - display.bounds.y) * ky, w: own.width * kx, h: own.height * ky }
    : null;
  return { width, height, bgra: source.thumbnail.toBitmap(), mask };
});

handle('arm', (on) => {
  armed = on === true;
  // Loaded now, so that the first click does not wait for it.
  if (armed) import('@nut-tree-fork/nut-js').catch(() => {});
});

/** x and y are 0..1 across the captured screen, so image scaling does not matter. */
handle('click', async (id, x, y, again = 0) => {
  if (!armed) return { ok: false, why: 'Automatic clicking is off' };
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return { ok: false, why: 'Target is off the screen' };
  const { bounds, scaleFactor } = findDisplay(id);
  const dip = { x: bounds.x + x * bounds.width, y: bounds.y + y * bounds.height };
  const own = win.getBounds();
  const covered = win.isVisible() && !win.isMinimized() && dip.x >= own.x && dip.x <= own.x + own.width && dip.y >= own.y && dip.y <= own.y + own.height;
  if (covered) return { ok: false, why: 'This window covers the ticket. Move it aside' };

  const { Button, Point, mouse } = await import('@nut-tree-fork/nut-js');
  mouse.config.autoDelayMs = 0;
  let point = dip; // macOS works in points
  if (process.platform === 'win32') point = screen.dipToScreenPoint({ x: Math.round(dip.x), y: Math.round(dip.y) });
  else if (process.platform === 'linux') point = { x: dip.x * scaleFactor, y: dip.y * scaleFactor };
  const to = new Point(Math.round(point.x), Math.round(point.y));
  // The game only notices the button under the pointer after it has seen the pointer move there.
  // It looks once a frame, so a slow computer needs longer: more time with each further try.
  const pause = 60 * (1 + Math.min(3, Number(again) || 0));
  await mouse.setPosition(new Point(to.x - 3, to.y - 3));
  await wait(pause);
  await mouse.setPosition(to);
  await wait(pause);
  if (!armed) return { ok: false, why: 'Stopped' };
  await mouse.pressButton(Button.LEFT);
  await wait(pause + 20);
  await mouse.releaseButton(Button.LEFT);
  return { ok: true };
});

/**
 * Listens for the guard's signal key while the game is in front. Key presses only pass
 * through: the game still gets them, and nothing but "signal" leaves this function.
 */
let hook = null;
handle('listen', async (on) => {
  if (!on) {
    hook?.stop();
    hook = null;
    return;
  }
  if (hook) return;
  const [{ uIOhook, UiohookKey: K }, { getActiveWindow }] = await Promise.all([import('uiohook-napi'), import('@nut-tree-fork/nut-js')]);
  if (hook) return;
  const kind = (e) => {
    if (e.keycode === K.Z || e.keycode === K.Y) return 'signal';
    if (e.keycode === K.Slash || e.keycode === K.NumpadDivide || (e.keycode === K['7'] && e.shiftKey)) return 'chat';
    return [K.Enter, K.NumpadEnter, K.Escape].includes(e.keycode) ? 'end' : null;
  };
  const inGame = async () => {
    try {
      return /^Roblox\b/i.test(await (await getActiveWindow()).title);
    } catch {
      return false;
    }
  };
  const keys = new SignalKeys();
  uIOhook.removeAllListeners();
  // One at a time and in order: a quick tap is released before its window check is done.
  let queue = Promise.resolve();
  const inOrder = (fn) => (queue = queue.then(fn).catch(console.error));
  uIOhook.on('keydown', (e) => {
    const key = kind(e);
    if (!key) return;
    inOrder(async () => {
      if (keys.press(key, { inGame: await inGame(), modified: e.ctrlKey || e.altKey || e.metaKey })) win?.webContents.send('signal');
    });
  });
  uIOhook.on('keyup', (e) => {
    const key = kind(e);
    if (key) inOrder(() => keys.release(key));
  });
  uIOhook.on('mousedown', () => inOrder(() => keys.click()));
  uIOhook.start();
  hook = uIOhook;
});

/**
 * A small window above the game that lets every click through. state holds what its page shows and
 * on which screen; null closes it. place(area, state) says where it goes.
 */
function floating(channel, page, { width, height }, place) {
  let box = null;
  let last = null;
  handle(channel, (state) => {
    last = state;
    if (!state) {
      box?.destroy();
      box = null;
      return;
    }
    const at = { width, height, ...place(findDisplay(state.screen).workArea, state) };
    if (!box) {
      box = new BrowserWindow({
        ...at, frame: false, transparent: true, resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false, show: false,
        webPreferences: { preload: path.join(HERE, 'overlay-preload.cjs'), backgroundThrottling: false },
      });
      box.setAlwaysOnTop(true, 'screen-saver'); // above borderless full screen
      box.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      box.setIgnoreMouseEvents(true);
      box.setContentProtection(true); // not part of the pictures this app reads
      const made = box;
      made.webContents.once('did-finish-load', () => {
        if (made.isDestroyed()) return;
        made.webContents.send('state', last);
        made.showInactive();
      });
      made.loadURL(`app://ui/${page}`);
      return;
    }
    const now = box.getBounds();
    if (now.x !== at.x || now.y !== at.y) box.setBounds(at);
    box.webContents.send('state', state);
  });
}

const OVERLAY = { width: 380, height: 300 };
const CORNERS = ['top-left', 'top', 'top-right', 'bottom-left'];
floating('overlay', 'overlay.html', OVERLAY, (area, state) => {
  const corner = CORNERS.includes(state.corner) ? state.corner : 'top';
  return {
    x: Math.round(corner.endsWith('left') ? area.x : corner.endsWith('right') ? area.x + area.width - OVERLAY.width : area.x + (area.width - OVERLAY.width) / 2),
    y: Math.round(corner.startsWith('top') ? area.y : area.y + area.height - OVERLAY.height),
  };
});
// Below the place of the other overlay, and well above the driver's controls.
const DANGER = { width: 820, height: 110 };
floating('danger', 'danger.html', DANGER, (area) => ({ x: Math.round(area.x + (area.width - DANGER.width) / 2), y: Math.round(area.y + Math.max(OVERLAY.height, area.height * 0.2)) }));

let update = null;
let updates = null;
handle('update', () => update);
handle('install-update', () => (update?.state === 'ready' ? updates.restart() : shell.openExternal(updates.page)));

app.whenReady().then(() => {
  protocol.handle('app', (request) => {
    const file = path.join(UI, decodeURIComponent(new URL(request.url).pathname));
    if (!file.startsWith(UI + path.sep)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });
  win = new BrowserWindow({
    width: 440,
    height: 760,
    minWidth: 360,
    backgroundColor: '#0d1b2a',
    autoHideMenuBar: true,
    icon: path.join(HERE, 'icon.png'),
    // Keep reading the screen while the game is in front of this window.
    webPreferences: { preload: path.join(HERE, 'preload.cjs'), backgroundThrottling: false },
  });
  // The overlay does not count as a window: closing this one ends the app.
  win.on('closed', () => app.quit());
  // Not protected from capture: that shows as black or not at all on some computers and in every
  // screen share. The window's own place in a picture is blanked instead (see 'capture').
  watchHealth(win);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadURL('app://ui/index.html');
  updates = followUpdates((found) => {
    update = found;
    if (!win.isDestroyed()) win.webContents.send('update', found);
  });
  globalShortcut.register('F8', () => {
    armed = false;
    win?.webContents.send('stop');
  });
});
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  hook?.stop();
});
