import { Capacitor } from '@capacitor/core';
import { store } from './dom.js';

export const isApp = Capacitor.isNativePlatform();
/** The Android and desktop apps carry their own pages, so they must be told where the server is. */
export const needsAddress = isApp || 'desktop' in window;

export const defaultServer = needsAddress ? import.meta.env.VITE_SERVER_URL || '' : location.origin;

/** The address saved on this device, or the default. */
export const serverAddress = () => store.get('server') || defaultServer;

export function normaliseServer(text) {
  const t = text.trim().replace(/\/+$/, '');
  if (!t) return '';
  if (/\s/.test(t)) throw new TypeError('An address has no spaces');
  const url = new URL(/^https?:\/\//i.test(t) ? t : `${/^(localhost|\d+\.\d+\.\d+\.\d+)(:|$)/.test(t) ? 'http' : 'https'}://${t}`);
  return url.origin;
}

export class Connection {
  constructor(handlers) {
    this.handlers = handlers;
    this.seat = null;
    this.retry = 0;
    /** Tells who is signed in, for the statistics. */
    this.account = () => undefined;
  }

  /** first: a create or join message. Reconnects re-join with the token by themselves. */
  open(first) {
    this.close();
    this.closed = false;
    this.first = first;
    this.#connect();
  }

  #connect() {
    const base = serverAddress();
    let ws;
    try {
      ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws`);
    } catch {
      this.closed = true;
      this.handlers.error({ code: 'address', message: 'The server address is not set or not valid.' });
      return;
    }
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ ...(this.seat ? { t: 'join', ...this.seat } : this.first), account: this.account() }));
    ws.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.t === 'joined') {
        this.seat = { code: msg.code, role: msg.role, token: msg.token };
        this.retry = 0;
        this.handlers.joined(this.seat);
      } else if (msg.t === 'state') this.handlers.state(msg.room);
      else if (msg.t === 'error') this.handlers.error(msg);
      else if (msg.t !== 'pong') this.handlers.other?.(msg);
      this.lastSeen = Date.now();
    };
    ws.onclose = ({ code }) => {
      if (this.closed || this.ws !== ws) return;
      if (code === 4000) {
        this.closed = true;
        this.handlers.error({ code: 'replaced', message: 'This role was opened on another device or tab.' });
        return;
      }
      this.handlers.offline();
      if (!this.seat && !this.accepted && this.retry >= 2) {
        this.closed = true;
        this.handlers.error({ code: 'unreachable', message: 'The server cannot be reached. Check your connection.' });
        return;
      }
      this.timer = setTimeout(() => this.#connect(), Math.min(8000, 500 * 2 ** this.retry++));
    };
    clearInterval(this.pinger);
    // A phone that slept can hold a dead socket: notice silence and reconnect.
    // In the background this may run only once a minute, so only an unanswered ping counts.
    this.lastSeen = Date.now();
    let asked = 0;
    this.pinger = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (asked > this.lastSeen) {
        if (Date.now() - asked > 15_000) ws.close();
        return;
      }
      asked = Date.now();
      ws.send('{"t":"ping"}');
    }, 10_000);
  }

  send(message) {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(message));
    return true;
  }

  act(action) {
    return this.send({ t: 'act', action });
  }

  /** The first message was accepted: from now on, keep reconnecting with it. */
  steady() {
    this.retry = 0;
    this.accepted = true;
  }

  close() {
    this.closed = true;
    this.seat = null;
    this.accepted = false;
    this.retry = 0;
    clearTimeout(this.timer);
    clearInterval(this.pinger);
    this.ws?.close();
  }
}
