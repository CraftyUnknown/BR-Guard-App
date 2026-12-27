import { isOver } from './time.js';

// Some stations on a timetable are only passed ({ pass: true }). They are shown, but the next
// station of a room is always one where the train stops.

/** The first station from index on where the train stops, or the length of the list. */
export function nextCall(stops, index) {
  let i = index;
  while (i < stops.length && stops[i].pass) i++;
  return i;
}

/** The station before index where the train stopped, or -1. */
export const lastCall = (stops, index) => stops.findLastIndex((s, i) => i < index && !s.pass);

/** The same timetable without the stations that are only passed. */
export function callsOnly(stops, next) {
  return { stops: stops.filter((s) => !s.pass), next: stops.slice(0, next).filter((s) => !s.pass).length };
}

/** True once a station lies behind the train. Between two stops, passed stations go by the clock. */
export const isBehind = (stops, next, i, clock) => i < next && !(stops[i].pass && i > lastCall(stops, next) && next < stops.length && !isOver(stops[i], clock));

/**
 * An edited timetable to save. The train went on while the form was open, so what was not changed there
 * is taken from now, not from when it was opened. opened, now: the room then and now; edited: { service, stops, next, nextPicked }.
 */
export function afterEditing(opened, now, { nextPicked = false, ...edited }) {
  const find = (stops, name) => stops.find((s) => s.name === name);
  const stops = edited.stops.map((s) => {
    const [was, is] = [find(opened.stops, s.name), find(now.stops, s.name)];
    if (!was || !is) return s;
    const kept = {};
    if (s.time === was.time) Object.assign(kept, { time: is.time }, is.byHand && { byHand: true });
    if ((s.arrival ?? null) === (was.arrival ?? null) && s.time === was.time) kept.arrival = is.arrival ?? null;
    if ((s.platform ?? null) === (was.platform ?? null)) kept.platform = is.platform ?? null;
    return { ...s, ...kept };
  });
  const current = nextPicked ? -1 : stops.findIndex((s) => s.name === now.stops[now.next]?.name);
  return { ...edited, stops, next: current < 0 ? edited.next : current };
}
