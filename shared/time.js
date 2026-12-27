export const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** "16:56" -> minutes since midnight, or null. */
export function parseTime(text) {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(String(text ?? ''));
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return +m[1] * 60 + +m[2];
}

export function formatTime(minutes) {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** An arrival belongs to a departure when it is at most an hour before it. Returns it, or null. */
export function arrivalBefore(arrival, departure) {
  if (!Number.isInteger(arrival) || !Number.isInteger(departure) || arrival < 0 || arrival > 1439) return null;
  const wait = (departure - arrival + 1440) % 1440;
  return wait > 0 && wait <= 60 ? arrival : null;
}

export function describeDelay(delay) {
  if (!delay) return 'On time';
  return `Approx. ${Math.abs(delay)} min ${delay > 0 ? 'late' : 'early'}`;
}

/** Dates are plain ISO strings (yyyy-mm-dd), so they compare correctly with < and >. */
export function isoDate(y, m, d) {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

export function addDays(iso, n) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

export function showDate(iso) {
  const [y, m, d] = iso.split('-');
  return `${d} ${MONTHS[+m - 1][0]}${MONTHS[+m - 1].slice(1).toLowerCase()} ${y}`;
}

/** Today's date in the UK, used until the game's own date has been read. */
export function ukToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(now);
}

/**
 * The day it is in the game, which goes by the UK's. Its info panel only has a say around midnight,
 * where its day may change a little earlier or later. At any other time a different day there was
 * misread or is from yesterday. seen: { today, readAt } as read from the panel.
 */
export function gameToday({ today = null, readAt = 0 } = {}, now = Date.now()) {
  const uk = ukToday(new Date(now));
  const minutes = ukMinutes(now);
  if (!today || now - readAt > 15 * 60_000 || (minutes >= 120 && minutes < 1320)) return uk;
  const then = ukToday(new Date(readAt));
  const apart = [-1, 1].find((n) => addDays(then, n) === today);
  return apart ? addDays(uk, apart) : uk;
}

/** Minutes since midnight in the UK, which is the time the game's clock shows. */
export function ukMinutes(now = Date.now()) {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now).split(':');
  return +h * 60 + +m;
}

/** How a station that lies behind the train went; '' if it was on time. */
export function describePast({ delay = 0, arrived = delay }) {
  const minutes = (n) => (n ? `${Math.abs(n)} min ${n > 0 ? 'late' : 'early'}` : 'on time');
  if (arrived === delay) return delay ? minutes(delay)[0].toUpperCase() + minutes(delay).slice(1) : '';
  return `Arrived ${minutes(arrived)}, left ${minutes(delay)}`;
}

/**
 * True once the clock has gone past a stop's departure minute. More than three hours past is
 * taken as a different day or a wrong clock, not as a departure.
 */
export function isOver(stop, clock) {
  const past = ((((clock - stop.time - (stop.delay ?? 0) + 720) % 1440) + 1440) % 1440) - 720;
  return past >= 1 && past <= 180;
}

/**
 * Minutes to add to a game time to get this device's own time. Rooms keep times as the game
 * shows them; every screen converts, so guard and driver may be in different countries.
 * clockOffset is how far the game's clock is ahead of UK time (normally 0).
 */
export function zoneShift(clockOffset = 0, now = new Date()) {
  const local = now.getHours() * 60 + now.getMinutes();
  const diff = local - ukMinutes(now) - clockOffset;
  return ((((diff + 720) % 1440) + 1440) % 1440) - 720;
}

/** The same for a device in another place, given as a time zone name. */
export function shiftFor(zone, clockOffset = 0, now = Date.now()) {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now).split(':');
  return +h * 60 + +m - ukMinutes(now) - clockOffset;
}

/** Alerts carry their time separately so that each device can show its own. */
export const alertText = (alert, shift) => (alert.time === null || alert.time === undefined ? alert.text : alert.text.replace('{time}', formatTime(alert.time + shift)));

/** "in 4 min", "in 25 s", "now" or "2 min ago" for a stop, by the game's clock. */
export function untilStop(stop, clock, seconds = 0) {
  const left = ((((stop.time + (stop.delay ?? 0) - clock + 720) % 1440) + 1440) % 1440) - 720;
  if (left === 0) return 'now';
  if (left === 1 && seconds) return `in ${60 - seconds} s`;
  const size = Math.abs(left) < 60 ? `${Math.abs(left)} min` : `${Math.floor(Math.abs(left) / 60)} h ${Math.abs(left) % 60} min`;
  return left > 0 ? `in ${size}` : `${size} ago`;
}
