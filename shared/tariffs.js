import { formatTime, ukMinutes, ukToday } from './time.js';

/** Hours of each ticket type on weekdays, in minutes since midnight. At weekends all are good all day, as are Anytime and Advance always. */
const HOURS = {
  offpeak: [[0, 360], [570, 1440]],
  // The evening's hours run on into the night, until 04:30.
  superoffpeak: [[0, 270], [600, 930], [1170, 1440]],
};

/** Which ticket types are good at a time. clockOffset: how far the game's clock is ahead of UK time, in minutes. */
export function tariffsAt(now = Date.now(), clockOffset = 0) {
  const there = now + clockOffset * 60_000;
  const minutes = Math.floor(ukMinutes(there));
  const weekend = [0, 6].includes(new Date(`${ukToday(new Date(there))}T12:00:00Z`).getUTCDay());
  const good = (type) => weekend || HOURS[type].some(([a, b]) => minutes >= a && minutes < b);
  return { anytime: true, offpeak: good('offpeak'), superoffpeak: good('superoffpeak') };
}

/**
 * The same, but what the game's own info panel said, or the guard set by hand, comes first until the hours next change.
 * seen: { offpeak: { ok, at }, … }
 */
export function tariffsNow(seen = {}, clockOffset = 0, now = Date.now()) {
  const period = (at) => JSON.stringify([ukToday(new Date(at + clockOffset * 60_000)), tariffsAt(at, clockOffset)]);
  const out = tariffsAt(now, clockOffset);
  for (const [type, { ok, at }] of Object.entries(seen)) if (period(at) === period(now)) out[type] = ok;
  return out;
}

export function noteTariffs(seen, read = {}, now = Date.now()) {
  for (const [type, ok] of Object.entries(read)) seen[type] = { ok, at: now };
}

/**
 * The same from the game's info panel. A colour that says otherwise than the clock may be misread, so
 * the panel has to say it twice in a row. Returns true if it should be read again soon.
 */
export function readTariffs(seen, read = {}, doubts = {}, clockOffset = 0, now = Date.now()) {
  const expected = tariffsAt(now, clockOffset);
  let again = false;
  for (const [type, ok] of Object.entries(read)) {
    if (ok === expected[type] || doubts[type] === ok) {
      noteTariffs(seen, { [type]: ok }, now);
      delete doubts[type];
    } else {
      doubts[type] = ok;
      again = true;
    }
  }
  return again;
}

/** "before 06:00 and from 09:30" */
export const HOURS_TEXT = {
  offpeak: `before ${formatTime(360)} and from ${formatTime(570)} on weekdays`,
  superoffpeak: `${formatTime(600)} to ${formatTime(930)} and from ${formatTime(1170)} on weekdays`,
};
