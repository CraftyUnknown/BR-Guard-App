import { formatTime, ukToday, zoneShift } from '../../shared/time.js';
import { attempt } from './account.js';
import { api, signedIn } from './api.js';
import { h, openDialog, toast } from './dom.js';
import { serverAddress } from './net.js';

const EVERY = 15_000;
const day = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** Shifts planned ahead. onTimetable(options) shows the timetable form; onOpen(seat) enters a room. */
export function openPlanner({ code = null, onLeave, onOpen, onTimetable, onSignIn }) {
  const body = h('div.page-body');
  const title = h('h1', {}, 'Shift planner');
  const el = h('div.page', {}, h('header', {}, h('button.quiet', { onclick: () => (current ? list() : onLeave()) }, 'Back'), title), body);
  let current = null;
  let timer;
  let turn = 0;
  const show = (...parts) => body.replaceChildren(...parts.flat(3).filter(Boolean));
  const problem = (err, again) => {
    if (!err.code) console.error(err);
    show(h('p.status.bad', { role: 'status' }, err.message), h('button', { onclick: again }, 'Try again'));
  };

  const openForm = () => h('form.join', { onsubmit: (e) => { e.preventDefault(); open(new FormData(e.target).get('code')); } },
    h('input.code-input', { name: 'code', placeholder: 'Shift code', maxLength: 6, required: true, autocapitalize: 'characters', autocomplete: 'off', spellcheck: false, 'aria-label': 'Shift code' }), h('button', {}, 'Open shift'));

  async function list() {
    const mine = ++turn;
    clearTimeout(timer);
    current = null;
    dispatchEvent(new Event('steps'));
    title.textContent = 'Shift planner';
    if (!signedIn()) return show(h('p', {}, 'Plan trains ahead with your crew: everyone picks the trains they drive or guard, and opens the room from here.'), openForm(), h('p.hint', {}, 'You need an account to plan a shift or take a train.'), h('button.primary', { onclick: () => onSignIn() }, 'Sign in or create an account'));
    show(h('p.hint', {}, 'Loading'));
    let plans;
    try {
      ({ plans } = await api('plans'));
    } catch (err) {
      return mine === turn && (err.code === 'signed_out' ? list() : problem(err, list));
    }
    if (mine !== turn) return;
    const make = h('button.primary', {}, 'Plan shift');
    show(
      openForm(),
      h('form.fields', { onsubmit: (e) => { e.preventDefault(); const f = new FormData(e.target); attempt(make, async () => display((await api('plan-create', { title: f.get('title'), date: f.get('date') })).plan)); } },
        h('h2', {}, 'New shift'),
        h('label.field', {}, h('span', {}, 'Name'), h('input', { name: 'title', required: true, maxLength: 40, placeholder: 'Sunday evening' })),
        h('label.field', {}, h('span', {}, 'Day'), h('input', { name: 'date', type: 'date', required: true, value: ukToday(), min: ukToday() })),
        h('div.actions', {}, make)),
      h('h2', {}, 'Your shifts'),
      plans.length ? h('ol.cards', {}, ...plans.map((p) => h('li', {}, h('button.card-row', { onclick: () => open(p.code) }, h('span', {}, h('strong', {}, p.title), h('small', {}, `${day(p.date)}. ${p.trains} ${p.trains === 1 ? 'train' : 'trains'}, ${p.seats ? `you are on ${p.seats}` : 'none of them yours yet'}`)), h('span', {}, p.code))))) : h('p.hint', {}, 'Shifts you plan or take part in appear here.'));
  }

  async function open(wanted) {
    const mine = ++turn;
    clearTimeout(timer);
    current ??= { code: wanted };
    dispatchEvent(new Event('steps'));
    try {
      const { plan } = await api('plan', { code: wanted });
      if (mine === turn) display(plan);
    } catch (err) {
      if (mine !== turn) return;
      if (err.code !== 'unknown') return problem(err, () => open(wanted));
      toast(err.message, 'bad');
      list();
    }
  }

  function display(plan) {
    const mine = ++turn;
    current = plan;
    title.textContent = plan.title;
    clearTimeout(timer);
    timer = setTimeout(async function again() {
      try {
        const next = await api('plan', { code: plan.code });
        // Not while a button is being used or a dialog is open
        if (mine === turn && !document.querySelector('dialog[open]') && !body.matches(':active')) return display(next.plan);
      } catch { /* the next round tries again */ }
      if (mine === turn) timer = setTimeout(again, EVERY);
    }, EVERY);
    const shift = zoneShift();
    const call = (name, more) => async (e) => attempt(e.currentTarget, async () => display((await api(name, { code: plan.code, ...more })).plan));
    const seat = (t, role) => {
      const label = role === 'guard' ? 'Guard' : 'Driver';
      const who = t.crew[role];
      const change = (take) => call('plan-seat', { id: t.id, role, take });
      const enter = (e) => attempt(e.currentTarget, async () => onOpen(await api('plan-open', { code: plan.code, id: t.id, role })));
      return h('div.seat', {}, h('span', {}, `${label}: `, h('b', {}, who?.name ?? 'free')),
        !signedIn() || t.state === 'done' ? null :
        who?.me ? [h('button.primary', { onclick: enter }, t.state === 'running' ? 'Join room' : 'Open room'), h('button.quiet', { onclick: change(false) }, 'Give up')] :
        !who ? h('button', { onclick: change(true) }, `Take ${role}`) : plan.mine ? h('button.quiet', { onclick: change(false) }, 'Free it') : null);
    };
    const send = async () => {
      const url = /^https:/.test(serverAddress()) ? `${serverAddress()}/?shift=${plan.code}` : undefined;
      try {
        if (navigator.share) await navigator.share({ title: plan.title, text: `Take a train in “${plan.title}”, ${day(plan.date)}. Shift code: ${plan.code}`, url });
        else {
          await navigator.clipboard.writeText(url ?? plan.code);
          toast('Copied. Send it to your crew.');
        }
      } catch (err) {
        if (err?.name !== 'AbortError') toast(`Shift code: ${plan.code}`);
      }
    };
    const edit = (t) => onTimetable({ heading: t ? 'Edit train' : 'Add a train', initial: t ?? null, submitLabel: t ? 'Save train' : 'Add to shift',
      onDone: async (timetable) => display((await api('plan-train', { code: plan.code, id: t?.id, timetable })).plan) });
    const remove = (text, run) => openDialog((close) => [h('h2', {}, text), h('div.stack', {}, h('button.primary', { onclick: (e) => attempt(e.currentTarget, async () => { await run(); close(); }) }, 'Delete'), h('button.quiet', { onclick: close }, 'Keep'))], 'sheet');
    show(
      h('p', {}, `${day(plan.date)}, planned by ${plan.owner}`),
      h('div.actions', {}, h('button', { onclick: send }, `Share code ${plan.code}`), plan.mine ? h('button.primary', { onclick: () => edit(null) }, 'Add a train') : null),
      signedIn() ? null : h('p.warning', {}, 'Sign in to take a train. ', h('button', { onclick: () => onSignIn(plan.code) }, 'Sign in')),
      plan.conflicts.length ? h('div.warning', {}, h('strong', {}, 'Two trains at one platform'), ...plan.conflicts.map((c) => h('p', {}, `${formatTime(c.from + shift)} ${c.station}, platform ${c.platform}: ${c.a} and ${c.b}`))) : null,
      plan.trains.length ? h('ol.cards.plan', {}, ...plan.trains.map((t) => {
        const start = t.stops[0];
        const end = t.stops.at(-1);
        return h(`li${t.state === 'done' ? '.over' : ''}`, {},
          h('div', {}, h('strong', {}, `${formatTime(start.time + shift)} ${start.name} to ${end.name}`), h('small', {}, `${t.service}, arrives ${formatTime((end.arrival ?? end.time) + shift)}. `, t.state === 'running' ? h('b.running', {}, `Running, next ${t.next}${t.delay > 0 ? `, ${t.delay} min late` : ''}`) : t.state === 'done' ? 'Finished' : `${t.stops.filter((s) => !s.pass).length} stops`)),
          seat(t, 'guard'), seat(t, 'driver'),
          plan.mine ? h('div.actions', {}, t.state === 'planned' ? h('button.quiet', { onclick: () => edit(t) }, 'Edit') : null, h('button.quiet', { onclick: () => remove(`Delete the ${formatTime(start.time + shift)} to ${end.name}?`, async () => display((await api('plan-train', { code: plan.code, id: t.id, timetable: null })).plan)) }, 'Delete')) : null);
      })) : h('p.hint', {}, plan.mine ? 'Add the first train by scanning its timetable.' : 'No trains yet.'),
      plan.mine ? h('button.quiet', { onclick: () => remove(`Delete “${plan.title}”?`, async () => { await api('plan-delete', { code: plan.code }); list(); }) }, 'Delete this shift') : null);
  }

  if (code) open(code);
  else list();
  return { el, steps: () => (current ? [list] : []), close() { turn = -1; clearTimeout(timer); } };
}
