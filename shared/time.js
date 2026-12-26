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
