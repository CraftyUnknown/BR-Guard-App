import { callsOnly } from './calls.js';
import { findStation } from './network.js';
import { letters } from './text.js';
import { addDays, showDate, ukToday } from './time.js';

/** Tickets guards sell in the app. They carry no price and are only good for the game. */
export const TICKET_TYPES = ['Single', 'Return'];
export const CLASSES = ['Standard', 'First'];
export const MAX_PASSENGERS = 9;
/** Days after the outward journey on which a return ticket still brings people back. */
const RETURN_DAYS = 30;

/** The ticket code in a scanned text: https://server/?ticket=CODE, or null. */
export const ticketCode = (text) => /[?&]ticket=([\w-]{20,400}\.[\w-]{10,60})(?:[&#]|$)/.exec(text ?? '')?.[1] ?? null;

/** The day a ticket counts for: trains running past midnight still belong to the evening before. */
export const travelDay = (now) => ukToday(new Date(now - 4 * 3600_000));

export const lastDay = (ticket) => (ticket.type === 'Return' ? addDays(ticket.date, RETURN_DAYS) : ticket.date);

const same = (a, b) => letters(findStation(a) ?? a) === letters(findStation(b) ?? b);

/**
 * Judges a genuine ticket on this train. Returns { status, reasons, wrong, back }, where back says
 * that it is being used for the return journey.
 */
export function judgeSold(ticket, { stops: all, next: at, skipped = false }, today) {
  const { stops, next } = callsOnly(all, at);
  const problems = [];
  const checks = [];
  const wrong = [];
  const problem = (field, text) => {
    problems.push(text);
    wrong.push(field);
  };
  const index = (name) => stops.findIndex((s) => same(s.name, name));
  let [from, to] = [index(ticket.from), index(ticket.to)];
  // The way back runs from the destination to the origin.
  const back = ticket.type === 'Return' && from >= 0 && to >= 0 && from > to;
  const [start, end] = back ? [ticket.to, ticket.from] : [ticket.from, ticket.to];
  if (back) [from, to] = [to, from];

  if (ticket.date > today) problem('date', `Not valid until ${showDate(ticket.date)}`);
  else if (lastDay(ticket) < today) problem('date', `Expired ${showDate(lastDay(ticket))}`);
  else if (ticket.date < today && !back) {
    if (from >= 0 && to >= 0) problem('date', `The outward journey was on ${showDate(ticket.date)}`);
    else checks.push(`Dated ${showDate(ticket.date)}: only good as the return leg`);
  }

  const away = [[from, start], [to, end]].filter(([i]) => i < 0).map(([, name]) => name);
  if (away.length) checks.push(`This train does not stop at ${away.join(' or ')}. Is the passenger changing trains?`);
  if (from >= 0 && to >= 0 && from >= to) problem('to', 'Wrong direction for this train');
  else {
    if (from > next) problem('from', `Starts at ${start}, which is still ahead`);
    if (skipped && to >= 0 && to === next - 1) checks.push(`${end} should be behind you by the clock. Has the train left it?`);
    else if (to >= 0 && to < next) problem('to', `${end} has already been passed`);
  }
  if (problems.length) return { status: 'invalid', reasons: problems, wrong, back };
  if (checks.length) return { status: 'check', reasons: checks, wrong, back };
  return { status: 'valid', reasons: [], wrong, back };
}
