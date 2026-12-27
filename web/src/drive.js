import { ASPECTS, dangerText, showDistance } from '../../shared/drive.js';
import { h } from './dom.js';

const LAMPS = { green: ['green'], double: ['yellow', 'yellow'], yellow: ['yellow'], red: ['red'] };

/**
 * Writes the warning about a red signal ahead into an element, which is hidden while there is none.
 * It flashes until the train stands still.
 */
export function dangerView(el, drive, now = Date.now()) {
  const danger = drive?.signal?.aspect === 'red' && now - drive.at < 6000;
  el.hidden = !danger;
  if (!danger) return false;
  el.textContent = dangerText(drive, now);
  el.classList.toggle('moving', drive.speed !== 0);
  return true;
}

/** The next signal for the guard: a signal head with its lit lamps, and in words for who cannot tell the colours apart. All lamps are dark while it is not known. */
export function signalView(signal) {
  const aspect = signal?.aspect in ASPECTS ? signal.aspect : null;
  // As on the real thing, red is the lowest lamp; two yellows light both.
  const lit = { green: ['green', ''], double: ['yellow', 'yellow'], yellow: ['', 'yellow'], red: ['', 'red'] }[aspect] ?? ['', ''];
  return h(`p.next-signal${aspect === 'red' ? '.red' : ''}${aspect ? '' : '.unknown'}`, { role: 'status', 'aria-label': aspect ? `Next signal${signal.name ? ` ${signal.name}` : ''}: ${ASPECTS[aspect]}` : 'Next signal not known' },
    h('i', { 'aria-hidden': 'true' }, ...lit.map((c) => h(`b${c ? `.${c}` : ''}`))),
    h('span', {}, aspect ? ASPECTS[aspect] : 'Signal', h('small', {}, aspect ? signal.name ?? 'Next signal' : 'unknown')));
}

/** Speed, limit, next signal and the hint to brake, as read from the driver's screen. */
export function driveView(drive) {
  if (!drive) return null;
  const { speed, limit, signal, distance, over, brake } = drive;
  return h(`div.drive${over ? '.over' : ''}`, {},
    h('div.drive-facts', {},
      speed === null ? null : h('p.speed', {}, h('b', {}, String(speed)), ' mph'),
      limit === null ? null : h('p.limit', { 'aria-label': `Speed limit ${limit}` }, String(limit)),
      signal ? h('p.signal', {}, h('span.lamps', { 'aria-hidden': 'true' }, ...(LAMPS[signal.aspect] ?? []).map((c) => h(`i.${c}`))),
        h('span', {}, h('b', {}, ASPECTS[signal.aspect] ?? 'Signal'), h('small', {}, [signal.name, signal.distance === null ? null : `in ${showDistance(signal.distance)}`].filter(Boolean).join(' ') || 'Next signal'))) : null,
      distance === null ? null : h('p.to-stop', {}, h('b', {}, showDistance(distance)), h('small', {}, 'to the stop'))),
    brake ? h(`p.brake${brake.level === 2 ? '.hard' : ''}`, { role: 'status' }, `${brake.level === 2 ? 'Brake now' : 'Start braking'} for ${brake.for}`) : over ? h('p.brake', { role: 'status' }, `Too fast: the limit is ${limit}`) : null);
}
