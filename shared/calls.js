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
