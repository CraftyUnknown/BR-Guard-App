import '@fontsource-variable/overpass';
import { alertText, describeDelay, formatTime, ukMinutes, untilStop, zoneShift } from '../../shared/time.js';
import { driveView } from '../../web/src/drive.js';
import { h } from '../../web/src/dom.js';
import './overlay.css';

const box = document.getElementById('overlay');
let state = null;

/** What the other side sent and this side has not seen yet, or the driver's latest reply. */
function news({ room, role }) {
  const me = role === 'cab' ? 'driver' : 'guard';
  const waiting = room.alerts.find((a) => a.to === me && !a.seen && a.kind !== 'reply');
  if (waiting) return { text: alertText(waiting, zoneShift(room.clockOffset)), flash: true };
  const reply = me === 'guard' && room.alerts.findLast((a) => a.kind === 'reply' && Date.now() - a.at < 60_000);
  return reply ? { text: `Driver: ${reply.text}`, flash: reply.text === 'Problem' } : null;
}

function draw() {
  if (!state?.room) return box.replaceChildren();
  const { room, online, drive } = state;
  const now = new Date();
  const s = room.stops[room.next];
  const delay = s?.delay ?? 0;
  const alert = news(state);
  box.replaceChildren(
    h('div.now', {}, h('span', {}, now.toTimeString().slice(0, 8)), h(`span${delay > 0 ? '.late' : ''}`, {}, online ? describeDelay(delay) : 'No connection')),
    s
      ? h('div.next', {}, h(`strong.time${delay ? '.late' : ''}`, {}, formatTime(s.time + delay + zoneShift(room.clockOffset))), h('strong.station', {}, s.name, s.platform ? h('span.track', {}, `P${s.platform}`) : null))
      : h('div.next', {}, h('strong', {}, 'Train terminated')),
    s ? h('p.until', {}, untilStop(s, ukMinutes() + room.clockOffset, now.getSeconds())) : '',
    (drive && Date.now() - drive.at < 6000 && driveView(drive)) || '',
    alert ? h(`p.news${alert.flash ? '.flash' : ''}`, {}, alert.text) : '',
  );
}

window.overlay.onState((next) => {
  state = next;
  document.body.dataset.corner = next.corner;
  draw();
});
(function tick() {
  draw();
  setTimeout(tick, 1005 - (Date.now() % 1000));
})();
