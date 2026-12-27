import { ASPECTS, showDistance } from '../../shared/drive.js';
import { h } from './dom.js';

const LAMPS = { green: ['green'], double: ['yellow', 'yellow'], yellow: ['yellow'], red: ['red'] };

/** Speed, limit, next signal and the hint to brake, as read from the driver's screen. */
export function driveView(drive) {
  if (!drive) return null;
  const { speed, limit, signal, distance, over, brake } = drive;
  return h(`div.drive${over ? '.over' : ''}`, {},
    h('div.drive-facts', {},
      speed === null ? null : h('p.speed', {}, h('b', {}, String(speed)), ' mph'),
      limit === null ? null : h('p.limit', { 'aria-label': `Speed limit ${limit}` }, String(limit)),
      signal ? h('p.signal', {}, h('span.lamps', { 'aria-hidden': 'true' }, ...(LAMPS[signal.aspect] ?? []).map((c) => h(`i.${c}`))),
        h('span', {}, h('b', {}, ASPECTS[signal.aspect] ?? 'Signal'), h('small', {}, `${signal.name} in ${showDistance(signal.distance)}`))) : null,
      distance === null ? null : h('p.to-stop', {}, h('b', {}, showDistance(distance)), h('small', {}, 'to the stop'))),
    brake ? h(`p.brake${brake.level === 2 ? '.hard' : ''}`, { role: 'status' }, `${brake.level === 2 ? 'Brake now' : 'Start braking'} for ${brake.for}`) : over ? h('p.brake', { role: 'status' }, `Too fast: the limit is ${limit}`) : null);
}
