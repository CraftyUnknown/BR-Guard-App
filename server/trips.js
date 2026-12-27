/** Follows one train from its first to its last station, for the trip report and the statistics. */
export const newTrip = (now, next) => ({ started: now, from: next, crew: {}, tickets: {}, sold: 0, messages: 0, done: false });

const apart = (a, b) => (((a - b) % 1440) + 1440) % 1440;
export const TICKETS = ['valid', 'invalid', 'check'];

/** Someone signed in took a role: what the train does from here on counts for them. */
export function board(trip, role, user, next) {
  if (trip.done || trip.crew[role]?.id === user?.id) return;
  if (user) trip.crew[role] = { id: user.id, name: user.name, from: next };
  else delete trip.crew[role];
}

/** The finished train as a report. Returns null if there was nothing to report. */
export function report(room, now) {
  const { trip, stops, service } = room;
  if (!trip || trip.done) return null;
  const list = stops.slice(trip.from).filter((s) => !s.pass);
  if (list.length < 2) return null;
  const planned = apart(list.at(-1).time, list[0].time);
  const count = (status) => Object.values(trip.tickets).filter((t) => t === status).length;
  return {
    id: `${room.code}-${room.version}-${trip.started}`, at: now, clockOffset: room.clockOffset, service, from: list[0].name, to: list.at(-1).name,
    stops: list.map((s) => ({ name: s.name, time: s.time, delay: s.delay, ...(Number.isInteger(s.arrived) && { arrived: s.arrived }), platform: s.platform })),
    crew: Object.fromEntries(Object.entries(trip.crew).map(([role, c]) => [role, c.name])),
    tickets: Object.fromEntries(TICKETS.map((s) => [s, count(s)])), sold: trip.sold, messages: trip.messages,
    // Nobody gets points for ending a train that never ran.
    counts: now - trip.started >= planned * 60_000 * 0.5,
  };
}

/** What one of the crew gets for it. */
export function credit(trip, role, stops, rep) {
  const from = Math.max(trip.crew[role].from, trip.from);
  const own = stops.slice(from).filter((s) => !s.pass);
  return {
    trips: 1, [role]: 1, stations: own.length, onTime: own.filter((s) => s.delay <= 0).length, delay: own.reduce((sum, s) => sum + s.delay, 0),
    ...(role === 'guard' && { checked: rep.tickets.valid + rep.tickets.invalid + rep.tickets.check, invalid: rep.tickets.invalid, sold: rep.sold }),
  };
}
