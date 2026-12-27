import { h, openDialog, store } from './dom.js';

const DEFAULTS = { notify: null, speak: false, countdown: true, connections: true };
/** Choices for this device. notify is null until the person was asked. */
export const settings = () => ({ ...DEFAULTS, ...store.get('settings') });
export const setSetting = (key, value) => store.set('settings', { ...store.get('settings'), [key]: value });

/** changes: { key: async (on) => whether it is on now } */
export function openSettings({ role, canNotify, changes }) {
  const option = (key, title, text, disabled = false) =>
    h('label.option', {},
      h('input', { type: 'checkbox', checked: !!settings()[key] && !disabled, disabled, onchange: async (e) => {
        const on = e.target.checked;
        setSetting(key, on);
        const now = await changes[key]?.(on);
        if (now === undefined || now === on) return;
        setSetting(key, now);
        e.target.checked = now;
      } }),
      h('strong', {}, title), h('span', {}, text));
  const crew = role !== 'passenger';
  openDialog((close) => [
    h('h2', {}, 'Settings for this device'),
    crew ? option('notify', 'Notifications in the background', canNotify ? 'Alerts reach you while another app is open or the phone is locked' : 'Not available in this browser. On an iPhone, add this page to your Home Screen and open it from there', !canNotify) : null,
    option('speak', 'Read aloud', crew ? 'Speaks the next station, delays and messages' : 'Speaks the next station and delays'),
    role === 'guard' ? option('countdown', 'Departure countdown', 'Sound and vibration 30 seconds before departure') : null,
    role === 'guard' ? option('connections', 'Connections', 'A small departure board below the next station, from 5 minutes before arrival') : null,
    h('button.quiet', { onclick: close }, 'Close'),
  ], 'sheet');
}
