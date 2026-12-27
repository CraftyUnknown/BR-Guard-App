/** What a guard or driver did since they started their shift. Kept on their own device. */
export const newShift = (now = Date.now()) => ({ since: now, tickets: [], sold: [], stops: {}, trains: [] });

const HISTORY = 500;
const FIELDS = ['type', 'from', 'to'];
const alike = (a, b) => FIELDS.every((k) => !a[k] || !b[k] || a[k] === b[k]);

/**
 * Adds a checked ticket. The same ticket is often judged more than once: again as more of it is
 * read (same), and by phone and computer (another source). Those update the entry instead. fresh: certainly another ticket.
 */
export function addTicket(shift, ticket, { source = 'phone', same = false, fresh = false, now = Date.now() } = {}) {
  const last = shift.tickets[0];
  const recent = last ? now - last.seen : Infinity;
  if (last && !fresh && alike(last, ticket) && recent < 60_000 && (last.source !== source || same || recent < 8000)) {
    for (const k of FIELDS) last[k] = ticket[k] ?? last[k];
    if (ticket.details) last.details = { ...ticket.details };
    Object.assign(last, { status: ticket.status, reasons: ticket.reasons ?? [], wrong: ticket.wrong ?? [], seen: now });
    return shift;
  }
  const { status, reasons = [], wrong = [], type = null, from = null, to = null, details } = ticket;
  shift.tickets.unshift({ at: now, seen: now, source, status, reasons, wrong, type, from, to, ...(details && { details }) });
  shift.tickets.length = Math.min(shift.tickets.length, HISTORY);
  return shift;
}

/** Remembers a sold ticket with its code, so that it can be printed again. */
export function addSale(shift, sale) {
  shift.sold = [sale, ...(shift.sold ?? [])].slice(0, 200);
  return shift;
}

/** Notes stations left behind and trains finished between two states of a room. Returns true if anything changed. */
export function followRoom(shift, before, room) {
  if (!before || before.code !== room.code) return false;
  const train = `${before.code}:${before.version}`;
  // The room went straight on to a timetable that was queued: the old train is done.
  const switched = room.version !== before.version;
  const finished = room.terminated || (switched && (before.queue?.length ?? 0) > (room.queue?.length ?? 0));
  if (switched && !finished) return false;
  let changed = false;
  // By name, because stations can be added while the train is under way.
  const left = (stops) => new Map(stops.filter((s) => !s.pass).map((s) => [`${train}:${s.name}`, s.delay]));
  const was = left(before.stops.slice(0, before.next));
  const now = left(finished ? before.stops : room.stops.slice(0, room.next));
  for (const key of was.keys()) if (!now.has(key)) changed = delete shift.stops[key] || changed;
  for (const [key, delay] of now) {
    if (was.has(key)) continue;
    shift.stops[key] = delay;
    changed = true;
  }
  const had = shift.trains.includes(train);
  if (finished !== had) {
    shift.trains = finished ? [...shift.trains, train] : shift.trains.filter((t) => t !== train);
    changed = true;
  }
  return changed;
}

export function summary({ tickets, stops, trains, sold = [] }) {
  const count = (status) => tickets.filter((t) => t.status === status).length;
  const wrong = {};
  for (const t of tickets) if (t.status === 'invalid' && t.wrong[0]) wrong[t.wrong[0]] = (wrong[t.wrong[0]] ?? 0) + 1;
  const delays = Object.values(stops);
  return {
    tickets: tickets.length, valid: count('valid'), invalid: count('invalid'), check: count('check'),
    reasons: Object.entries(wrong).sort((a, b) => b[1] - a[1]),
    sold: sold.length, trains: trains.length, stations: delays.length,
    onTime: delays.length ? Math.round((delays.filter((d) => d <= 0).length / delays.length) * 100) : null,
    delay: delays.length ? Math.round((delays.reduce((a, b) => a + b, 0) / delays.length) * 10) / 10 : null,
  };
}
