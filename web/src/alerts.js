import { alertText } from '../../shared/time.js';
import { h } from './dom.js';

let audio = null;
/** Browsers only allow sound after a tap, so this is called when a room is joined. */
export function unlockSound() {
  try {
    audio ??= new AudioContext();
    audio.resume();
  } catch {
    /* no sound on this device */
  }
}

const TUNES = { alert: [880, 660, 880], reply: [660, 880], soon: [740, 740] };
export function chime(tune = 'alert') {
  navigator.vibrate?.([250, 120, 250]);
  if (audio?.state !== 'running') return;
  for (const [i, freq] of TUNES[tune].entries()) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    const at = audio.currentTime + i * 0.18;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.25, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.16);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 0.17);
  }
}

export const REPLIES = ['Ready', 'Wait', 'Problem'];
const HEADINGS = { depart: 'Departure', delay: 'Delay', message: 'Message from guard', timetable: 'Timetable' };
let popup = null;
let shown = null;

/** What appears as a popup: the guard's alerts for the driver, the dispatcher's for both. */
export const isPopup = (alert, role) => !alert.seen && alert.to === role && (role === 'driver' || alert.from === 'dispatcher');

/** Full-screen flashing popup; stays until it is acknowledged. reply(text) answers the guard. */
export function showAlerts(alerts, role, acknowledge, { shift = 0, reply } = {}) {
  const waiting = alerts.filter((a) => isPopup(a, role));
  const alert = waiting[0];
  if (!alert) {
    popup?.remove();
    if (popup) dispatchEvent(new Event('steps'));
    popup = shown = null;
    return;
  }
  const more = waiting.length > 1 ? `${waiting.length - 1} more waiting` : '';
  if (shown === alert.id) {
    popup.querySelector('.more').textContent = more;
    return;
  }
  popup?.remove();
  shown = alert.id;
  const heading = alert.from === 'dispatcher' ? 'Message from dispatcher' : HEADINGS[alert.kind];
  popup = h(`div.alert.${alert.kind}`, { role: 'alertdialog', 'aria-label': heading },
    h('p.alert-kind', {}, heading),
    h('p.alert-text', {}, alertText(alert, shift)),
    h('p.more', {}, more),
    h('button', { onclick: () => acknowledge(alert.id) }, 'OK, seen'),
    alert.from === 'guard' && ['depart', 'message'].includes(alert.kind)
      ? h('div.alert-replies', {}, ...REPLIES.map((text) => h('button', { onclick: () => { acknowledge(alert.id); reply(text); } }, text)))
      : null,
  );
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  document.body.append(popup);
  dispatchEvent(new Event('steps'));
  popup.querySelector('button').focus();
  chime();
}
