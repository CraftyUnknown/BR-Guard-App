import { PROTOCOL } from '../../shared/protocol.js';
import { h, openDialog, store } from './dom.js';
import { defaultServer, isApp, normaliseServer, serverAddress } from './net.js';

const TIMEOUT = 60_000; // a sleeping server on a free host needs up to a minute to wake

/** Asks a server whether it is there. Resolves to { state, ms }; onWaking runs when it takes long. */
export function pingServer(address, { onWaking, signal } = {}) {
  if (!address) return Promise.resolve({ state: 'unset' });
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(address);
  if (!isApp && location.protocol === 'https:' && address.startsWith('http:') && !local) return Promise.resolve({ state: 'insecure' });
  return new Promise((resolve) => {
    let ws;
    let sent = 0;
    const finish = (result) => {
      clearTimeout(slow);
      clearTimeout(limit);
      signal?.removeEventListener('abort', abort);
      if (ws) ws.onclose = null;
      ws?.close();
      resolve(result);
    };
    const abort = () => finish({ state: 'aborted' });
    const slow = setTimeout(() => onWaking?.(), 4000);
    const limit = setTimeout(() => finish({ state: 'offline' }), TIMEOUT);
    signal?.addEventListener('abort', abort);
    try {
      ws = new WebSocket(`${address.replace(/^http/, 'ws')}/ws`);
    } catch {
      return finish({ state: 'offline' });
    }
    // Timed from an open connection, so connecting does not count as response time.
    ws.onopen = () => {
      sent = performance.now();
      ws.send('{"t":"ping"}');
    };
    ws.onmessage = ({ data }) => {
      let msg = null;
      try {
        msg = JSON.parse(data);
      } catch {
        /* not a BR Guard server */
      }
      if (msg?.t !== 'pong') return finish({ state: 'foreign' });
      finish({ state: msg.protocol === PROTOCOL ? 'online' : 'version', ms: Math.max(1, Math.round(performance.now() - sent)), newer: msg.protocol > PROTOCOL });
    };
    ws.onclose = () => finish({ state: 'offline' });
  });
}

const LOOKS = {
  checking: ['wait', 'Checking', 'Contacting the server.'],
  waking: ['wait', 'Waking up', 'No answer yet. A sleeping server can take up to a minute to start.'],
  online: ['good', 'Online', 'Rooms are ready to use.'],
  version: ['warn', 'Online, different version', ''],
  offline: ['bad', 'Offline', 'No BR Guard server answers at this address. Check the address and your connection.'],
  foreign: ['bad', 'Wrong server', 'Something answers at this address, but it is not BR Guard.'],
  insecure: ['bad', 'Blocked', 'This website is secure, so the browser only allows servers that start with https://.'],
  unset: ['warn', 'Not set', 'Enter the address of your BR Guard server.'],
};
function describe({ state, ms, newer }) {
  const [tone, title, text] = LOOKS[state];
  return { tone, title, ms, text: state === 'version' ? `Some things may not work. Update the ${newer ? 'app or reload the page' : 'server'}.` : text };
}

/** Keeps `show` up to date with a server's status until stopped. */
function watch(address, show, every) {
  const control = new AbortController();
  let timer;
  let last = null;
  const run = async () => {
    if (!document.hidden) {
      if (!last) show(describe({ state: 'checking' }));
      const result = await pingServer(address, { signal: control.signal, onWaking: () => show(describe({ state: 'waking' })) });
      if (control.signal.aborted) return;
      last = result;
      show(describe(result));
    }
    timer = setTimeout(run, every);
  };
  run();
  return () => {
    control.abort();
    clearTimeout(timer);
  };
}

/** Button for the start screen: shows the server's status and opens its settings. */
export function serverButton() {
  const label = h('span');
  const el = h('button.server-button.wait', { onclick: () => serverDialog(start) }, h('i.lamp'), label);
  let stop = null;
  function start() {
    stop?.();
    stop = watch(serverAddress(), ({ tone, title, ms }) => {
      if (stop && !el.isConnected) return stop();
      el.className = `server-button ${tone}`;
      label.textContent = `Server: ${title}${ms ? `, ${ms} ms` : ''}`;
    }, 30_000);
  }
  start();
  return el;
}

export function serverDialog(onSaved = () => {}) {
  let stop = null;
  const title = h('strong');
  const text = h('p');
  const box = h('div.server-status', { role: 'status' }, h('i.lamp'), h('div', {}, title, text));
  const note = h('p.server-note', { role: 'status' });
  const say = (message, bad = false) => {
    note.textContent = message;
    note.classList.toggle('bad', bad);
  };
  const input = h('input', { value: serverAddress(), placeholder: 'https://your-server.example', inputMode: 'url', autocapitalize: 'off', autocomplete: 'off', spellcheck: false, 'aria-label': 'Server address' });
  const check = (address) => {
    stop?.();
    stop = watch(address, (d) => {
      box.className = `server-status ${d.tone}`;
      title.textContent = d.ms ? `${d.title}, answers in ${d.ms} ms` : d.title;
      text.textContent = d.text;
    }, 5000);
  };
  const read = () => {
    say('');
    try {
      return normaliseServer(input.value);
    } catch {
      say('That is not a valid address.', true);
      return null;
    }
  };
  const save = (address) => {
    // The default is not stored, so this device follows it if it ever changes.
    store.set('server', address && address !== defaultServer ? address : null);
    input.value = serverAddress();
    say('Saved on this device.');
    check(serverAddress());
    onSaved();
  };
  const dialog = openDialog((close) => [
    h('h2', {}, 'Server'),
    h('p.hint', {}, 'Guard and driver must use the same server. The address is saved on this device only.'),
    box,
    h('form', { onsubmit: (e) => { e.preventDefault(); const a = read(); if (a !== null) save(a); } },
      input, note,
      h('div.actions', {},
        h('button.primary', {}, 'Save'),
        h('button', { type: 'button', onclick: () => { const a = read(); if (a !== null) check(a); } }, 'Test')),
    ),
    h('div.actions', {},
      defaultServer ? h('button.quiet', { onclick: () => save('') }, 'Use default') : null,
      h('button.quiet', { onclick: close }, 'Close')),
  ], 'sheet');
  dialog.addEventListener('close', () => stop?.());
  check(serverAddress());
}
