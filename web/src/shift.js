import { addSale, addTicket, followRoom, newShift, summary } from '../../shared/shift.js';
import { openSold } from './sell.js';
import { h, openDialog, store, toast } from './dom.js';

const WRONG = { ticket: 'Not genuine', type: 'Ticket type', from: 'Start station', to: 'Destination', date: 'Date', until: 'Return date', card: 'Fourthcard', cardUntil: 'Fourthcard expiry', class: 'Class', discount: 'Discount', smartcard: 'Smartcard' };
const STATUS = { valid: 'Valid', invalid: 'Invalid', check: 'Check' };

let shift = store.get('shift') ?? newShift();
const save = () => store.set('shift', shift);

export function recordTicket(ticket, options) {
  addTicket(shift, ticket, options);
  save();
  // The room counts results for the trip report. A ticket judged again keeps its number.
  dispatchEvent(new CustomEvent('ticket-recorded', { detail: { id: shift.tickets[0].at, status: shift.tickets[0].status } }));
}
export function recordProgress(before, room) {
  if (followRoom(shift, before, room)) save();
}

export function recordSale({ ticket, code }) {
  addSale(shift, { ticket, code });
  save();
}
export const soldTickets = () => shift.sold ?? [];

const clock = (at) => new Date(at).toTimeString().slice(0, 5);
const when = (at) => (new Date(at).toDateString() === new Date().toDateString() ? clock(at) : `${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${clock(at)}`);

export function openShift(guard) {
  let sure = false;
  const dialog = openDialog((close) => {
    const s = summary(shift);
    const fact = (value, label) => h('div', {}, h('dd', {}, String(value)), h('dt', {}, label));
    return [
      h('h2', {}, 'Your shift'),
      h('p.hint', {}, `Since ${when(shift.since)}. Kept on this device only.`),
      h('dl.totals', {},
        guard ? [fact(s.tickets, 'Tickets checked'), fact(s.valid, 'Valid'), fact(s.invalid, 'Invalid'), s.check ? fact(s.check, 'Doubtful') : null, fact(s.sold, s.sold === 1 ? 'Ticket sold' : 'Tickets sold')] : null,
        fact(s.trains, s.trains === 1 ? 'Train finished' : 'Trains finished'), fact(s.stations, 'Stations'),
        s.onTime === null ? null : [fact(`${s.onTime}%`, 'On time'), fact(`${s.delay} min`, 'Average delay')]),
      s.reasons.length ? h('p', {}, h('strong', {}, 'Why invalid: '), s.reasons.map(([k, n]) => `${WRONG[k] ?? k} ${n}×`).join(', ')) : null,
      guard ? h('h3', {}, 'Ticket history') : null,
      !guard ? null : shift.tickets.length ? h('ol.history', {}, ...shift.tickets.slice(0, 100).map((t) =>
        h('li', {},
          h('time', {}, clock(t.at)),
          h(`strong.${t.status}`, {}, STATUS[t.status]),
          h('span', {}, [t.type, t.from || t.to ? `${t.from ?? '?'} to ${t.to ?? '?'}` : null].filter(Boolean).join(', ') || 'Ticket'),
          t.status === 'valid' || !t.reasons.length ? null : h('small', {}, t.reasons.join('. ')))))
        : h('p.hint', {}, 'Tickets you check with the camera or your linked computer appear here.'),
      h('div.stack', {},
        guard && s.sold ? h('button', { onclick: () => { close(); openSold(); } }, 'Tickets sold') : null,
        h('button', { onclick: (e) => {
          if (!sure) {
            sure = true;
            e.target.textContent = 'Tap again to clear everything above';
            return;
          }
          shift = newShift();
          save();
          dialog.close();
          toast('New shift started');
        } }, 'Start a new shift'),
        h('button.quiet', { onclick: close }, 'Close')),
    ];
  }, 'sheet');
}
