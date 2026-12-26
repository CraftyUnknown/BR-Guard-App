import { callsOnly } from '../../shared/calls.js';
import { STATIONS } from '../../shared/network.js';
import { CLASSES, MAX_PASSENGERS, TICKET_TYPES, lastDay } from '../../shared/sold.js';
import { showDate } from '../../shared/time.js';
import { h, openDialog, toast } from './dom.js';
import { serverAddress } from './net.js';
import { printButtons } from './printer.js';
import { drawTicket } from './receipt.js';
import { recordSale, soldTickets } from './shift.js';

export const ticketUrl = (code) => `${serverAddress()}/?ticket=${code}`;
const clock = (at) => new Date(at).toTimeString().slice(0, 5);

/** Form for a new ticket. Starts with the stations of this train. */
export function openSell(room, act) {
  const calls = callsOnly(room.stops, room.next);
  const stops = calls.stops.map((s) => s.name);
  const here = Math.min(calls.next, stops.length - 1);
  const others = STATIONS.filter((s) => !stops.includes(s)).sort();
  const pick = (id, chosen) => h('select', { id, required: true },
    h('optgroup', { label: 'This train' }, ...stops.map((s, i) => h('option', { value: s, selected: i === chosen }, s))),
    h('optgroup', { label: 'All other stations' }, ...others.map((s) => h('option', { value: s }, s))));
  const from = pick('sell-from', Math.min(here, stops.length - 2));
  const to = pick('sell-to', stops.length - 1);
  const choice = (name, values) => h('div.choice', { role: 'radiogroup', 'aria-label': name }, ...values.map((v, i) => h('label', {}, h('input', { type: 'radio', name, value: v, checked: i === 0 }), v)));
  const count = h('output', {}, '1');
  const step = (by) => () => (count.textContent = String(Math.min(MAX_PASSENGERS, Math.max(1, +count.textContent + by))));
  const submit = h('button.primary', {}, 'Sell ticket');

  const dialog = openDialog((close) => h('form', {
      onsubmit(e) {
        e.preventDefault();
        if (from.value === to.value) return toast('Choose two different stations.', 'bad');
        const data = new FormData(e.target);
        const sent = act({ type: 'sell', ticket: { from: from.value, to: to.value, type: data.get('Ticket type'), class: data.get('Class'), passengers: +count.textContent } });
        submit.disabled = sent;
      },
    },
    h('h2', {}, 'Sell ticket'),
    h('label', { htmlFor: 'sell-from' }, 'From'), from,
    h('label', { htmlFor: 'sell-to' }, 'To'), to,
    choice('Ticket type', TICKET_TYPES),
    choice('Class', CLASSES),
    h('div.stepper', {}, h('span', {}, 'Passengers'), h('button', { type: 'button', onclick: step(-1), 'aria-label': 'One passenger less' }, '−'), count, h('button', { type: 'button', onclick: step(1), 'aria-label': 'One passenger more' }, '+')),
    submit,
    soldTickets().length ? h('button', { type: 'button', onclick: () => { close(); openSold(); } }, 'Tickets sold') : null,
    h('button.quiet', { type: 'button', onclick: close }, 'Close')), 'sheet');

  const sold = (e) => {
    recordSale(e.detail);
    dialog.close();
    showTicket(e.detail, () => openSell(room, act));
  };
  const failed = () => (submit.disabled = false);
  addEventListener('ticket-sold', sold);
  addEventListener('server-error', failed);
  dialog.addEventListener('close', () => {
    removeEventListener('ticket-sold', sold);
    removeEventListener('server-error', failed);
  });
}

/** A sold ticket exactly as it is printed. */
export function showTicket({ ticket, code }, another = null) {
  const drawn = drawTicket({ ticket, url: ticketUrl(code) });
  const paper = h('div.paper');
  drawn.then((canvas) => {
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `Ticket ${ticket.id}: ${ticket.type} from ${ticket.from} to ${ticket.to}`);
    paper.append(canvas);
  });
  openDialog((close) => [
    h('h2', {}, 'Ticket'),
    h('p.hint', {}, 'Print it, or let the passenger scan or photograph the code.'),
    paper,
    h('div.stack', {}, ...printButtons(() => drawn).filter(Boolean),
      another ? h('button', { onclick: () => { close(); another(); } }, 'Sell another') : null,
      h('button.quiet', { onclick: close }, 'Close')),
  ], 'sheet');
}

export function openSold() {
  openDialog((close) => [
    h('h2', {}, 'Tickets sold'),
    h('p.hint', {}, 'In this shift. Tap one to show or print it again.'),
    h('div.menu', {}, ...soldTickets().slice(0, 60).map((s) => h('button', { onclick: () => { close(); showTicket(s); } },
      h('strong', {}, `${s.ticket.from} to ${s.ticket.to}`), h('span', {}, `${clock(s.ticket.sold)}, ${s.ticket.type}, ${s.ticket.passengers === 1 ? '1 passenger' : `${s.ticket.passengers} passengers`}`)))),
    h('button.quiet', { onclick: close }, 'Close'),
  ], 'sheet');
}

/** What people see who scan a ticket with their phone's own camera. */
export async function showScannedTicket(code) {
  const body = h('div.stack', { role: 'status' }, h('p', {}, 'Checking the ticket'));
  openDialog((close) => [h('h2', {}, 'Train ticket'), body, h('button.quiet', { onclick: close }, 'Close')], 'sheet');
  try {
    const res = await fetch(`${serverAddress()}/ticket?code=${encodeURIComponent(code)}`);
    const { ticket: t, error, expired, uses } = await res.json();
    if (error) {
      body.replaceChildren(h('p.ticket-state.bad', {}, error === 'unknown' ? 'Cannot be verified' : 'Not a genuine ticket'), error === 'unknown' ? h('p.hint', {}, 'It was sold by another server, or before this one was reset.') : '');
      return;
    }
    body.replaceChildren(
      h(`p.ticket-state${expired ? '.bad' : ''}`, {}, expired ? 'Expired' : 'Genuine ticket'),
      h('p', {}, h('strong', {}, `${t.from} to ${t.to}`)),
      h('p', {}, `${t.type}, ${t.class}, ${t.passengers === 1 ? '1 passenger' : `${t.passengers} passengers`}`),
      h('p', {}, t.type === 'Return' ? `Outward ${showDate(t.date)}, return until ${showDate(lastDay(t))}` : `Valid on ${showDate(t.date)}`),
      h('p.hint', {}, uses.length ? `Checked by a guard: ${uses.map((u) => `${new Date(u.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${clock(u.at)}${u.back ? ' (return)' : ''}`).join(', ')}` : 'Not checked by a guard yet.'),
      h('p.hint', {}, 'For the Roblox game British Railway only. Not valid for travel.'));
  } catch {
    body.replaceChildren(h('p.ticket-state.bad', {}, 'The server cannot be reached. Try again in a moment.'));
  }
}
