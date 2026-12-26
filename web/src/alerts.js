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

function chime() {
  navigator.vibrate?.([250, 120, 250]);
  if (audio?.state !== 'running') return;
  for (const [i, freq] of [880, 660, 880].entries()) {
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

const HEADINGS = { depart: 'Departure', delay: 'Delay', message: 'Message from guard', timetable: 'Timetable' };
let popup = null;
let shown = null;

/** Full-screen flashing popup for the driver; stays until it is acknowledged. */
export function showDriverAlerts(alerts, acknowledge, shift = 0) {
  const waiting = alerts.filter((a) => !a.seen && a.from === 'guard');
  const alert = waiting[0];
  if (!alert) {
    popup?.remove();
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
  popup = h(`div.alert.${alert.kind}`, { role: 'alertdialog', 'aria-label': HEADINGS[alert.kind] },
    h('p.alert-kind', {}, HEADINGS[alert.kind]),
    h('p.alert-text', {}, alertText(alert, shift)),
    h('p.more', {}, more),
    h('button', { onclick: () => acknowledge(alert.id) }, 'OK, seen'),
  );
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  document.body.append(popup);
  popup.querySelector('button').focus();
  chime();
}
