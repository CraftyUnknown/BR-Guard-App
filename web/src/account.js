import { api, setSignedIn, signedIn } from './api.js';
import { h, toast } from './dom.js';
import { openReport } from './report.js';

const BOARDS = [['trips', 'Trips'], ['stations', 'Stations'], ['punctual', 'On time'], ['checked', 'Tickets checked']];
const when = (at) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const fact = (value, label) => h('div', {}, h('dd', {}, String(value)), h('dt', {}, label));

/** Runs a form or button without letting it be pressed twice; tells people what went wrong. */
export async function attempt(control, run) {
  if (control.disabled) return;
  control.disabled = true;
  try {
    await run();
  } catch (err) {
    if (!err.code) console.error(err);
    toast(err.code ? err.message : 'That did not work.', 'bad', 6000);
  } finally {
    control.disabled = false;
  }
}
const form = (cls, fields, submit, run, ...more) => {
  const button = h(cls.includes('.danger') ? 'button' : 'button.primary', {}, submit);
  return h(`form${cls}`, { onsubmit: (e) => { e.preventDefault(); attempt(button, () => run(new FormData(e.target))); } }, ...fields, h('div.actions', {}, button, ...more));
};
const field = (label, name, props = {}, hint) => h('label.field', {}, h('span', {}, label), h('input', { name, required: true, maxLength: 100, ...props }), hint ? h('small', {}, hint) : null);
const username = () => field('Name', 'name', { maxLength: 20, autocomplete: 'username', autocapitalize: 'off', spellcheck: false, pattern: '[A-Za-z0-9_]{3,20}', title: '3 to 20 letters, digits or underscores' });
const password = (label, name, fresh) => field(label, name, { type: 'password', minLength: fresh ? 8 : 1, autocomplete: fresh ? 'new-password' : 'current-password' });
const switches = (items, chosen, onPick, label) => h('div.switches', { role: 'group', 'aria-label': label }, ...items.map(([v, t]) => h('button', { type: 'button', 'aria-pressed': String(v === chosen), onclick: () => onPick(v) }, t)));

/** Account, friends and leaderboard. */
export function openAccount({ onLeave, onFollow, tab = null }) {
  const body = h('div.page-body');
  const tabs = h('div');
  const el = h('div.page', {}, h('header', {}, h('button.quiet', { onclick: onLeave }, 'Back'), h('h1', {}, 'Account')), tabs, body);
  let current = tab ?? 'stats';
  let list = { by: 'trips', period: 'week', friends: false };
  let shown = 0; // only the answer to the last question is drawn

  async function open(name) {
    current = name;
    const mine = ++shown;
    const me = signedIn();
    const names = me ? [['stats', 'Statistics'], ['friends', 'Friends'], ['leaders', 'Leaderboard'], ['settings', 'Settings']] : [['stats', 'Sign in'], ['new', 'New account'], ['leaders', 'Leaderboard']];
    if (!names.some(([n]) => n === current) && current !== 'recover') current = 'stats';
    tabs.replaceChildren(switches(names, current, open, 'Pages'));
    tabs.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    el.querySelector('h1').textContent = me ? me.name : 'Account';
    const page = me ? { stats, friends, leaders, settings }[current] : { stats: signIn, new: register, recover, leaders }[current];
    if (!body.children.length) body.replaceChildren(h('p.hint', {}, 'Loading'));
    try {
      const parts = await page();
      if (mine === shown) body.replaceChildren(...[parts].flat(3).filter(Boolean));
    } catch (err) {
      if (mine !== shown) return;
      if (err.code === 'signed_out') return open('stats');
      if (!err.code) console.error(err);
      body.replaceChildren(h('p.status.bad', { role: 'status' }, err.message), h('button', { onclick: () => open(current) }, 'Try again'));
    }
  }

  const enter = ({ token, me, recovery }) => {
    setSignedIn({ token, name: me.name });
    if (!recovery) return open('stats');
    shown++;
    tabs.replaceChildren();
    el.querySelector('h1').textContent = me.name;
    body.replaceChildren(
      h('h2', {}, 'Keep this recovery code'),
      h('p', {}, 'It is the only way back in if you forget your password, and it is shown only now. Write it down or take a screenshot.'),
      h('p.recovery', {}, recovery),
      h('div.actions', {},
        h('button', { onclick: () => navigator.clipboard.writeText(recovery).then(() => toast('Copied'), () => toast('Select the code and copy it by hand.', 'bad')) }, 'Copy'),
        h('button.primary', { onclick: () => open('stats') }, 'I have saved it')));
  };

  const signIn = () => [
    form('.fields', [username(), password('Password', 'password')], 'Sign in', async (f) => enter(await api('login', Object.fromEntries(f))),
      h('button.quiet', { type: 'button', onclick: () => open('recover') }, 'Forgot password')),
    h('p.hint', {}, 'With an account, your finished trips count towards your statistics, and you can add friends and plan shifts. Everything else works without one.')];

  const register = () => {
    const listed = h('input', { type: 'checkbox', name: 'listed' });
    return [
      form('.fields', [username(), password('Password, at least 8 characters', 'password', true),
        h('p.warning', {}, 'Do not use your Roblox password. BR Guard is not part of Roblox and never needs it.'),
        h('label.option', {}, listed, h('strong', {}, 'Show me on the public leaderboard'), h('span', {}, 'Your name and totals. Friends see them either way')),
      ], 'Create account', async (f) => enter(await api('register', { name: f.get('name'), password: f.get('password'), listed: listed.checked }))),
      h('p.hint', {}, 'No e-mail address is needed. The server stores your name, a protected form of your password, your friends and your trip results.')];
  };

  const recover = () => form('.fields', [username(), field('Recovery code', 'recovery', { autocapitalize: 'characters', autocomplete: 'off', spellcheck: false, placeholder: 'XXXX-XXXX-XXXX-XXXX' }), password('New password, at least 8 characters', 'password', true)], 'Set new password',
    async (f) => enter(await api('recover', Object.fromEntries(f))), h('button.quiet', { type: 'button', onclick: () => open('stats') }, 'Cancel'));

  const numbers = (s) => h('dl.totals', {}, fact(s.trips, s.trips === 1 ? 'Trip' : 'Trips'), fact(s.stations, 'Stations'), s.punctual === null ? null : [fact(`${s.punctual}%`, 'On time'), fact(`${s.average} min`, 'Average delay')], fact(s.checked, 'Tickets checked'), fact(s.invalid, 'Invalid'), fact(s.sold, 'Tickets sold'));

  async function stats() {
    const { me } = await api('me');
    return [
      me.lasting ? null : h('p.warning', {}, 'This server has no database yet. Accounts and statistics are lost when it restarts.'),
      h('h2', {}, 'This week'), numbers(me.week), h('h2', {}, 'All time'), numbers(me.total),
      h('p.hint', {}, `${me.total.guard} as guard, ${me.total.driver} as driver. A trip counts when the train terminates after at least half of its planned time.`),
      h('h2', {}, 'Last trips'),
      me.trips.length ? h('ol.cards', {}, ...me.trips.map((t) => h('li', {}, h('button.card-row', { onclick: () => openReport(t) }, h('span', {}, h('strong', {}, `${t.from} to ${t.to}`), h('small', {}, `${when(t.at)}, ${t.role}, ${t.service}`)), h('span', {}, 'Report')))))
        : h('p.hint', {}, 'No trips yet. Create or join a room while signed in and take your train to its last station.')];
  }

  async function friends(given) {
    const { friends: people, requests } = given ?? (await api('friends'));
    const again = (data) => { const mine = ++shown; friends(data).then((p) => mine === shown && body.replaceChildren(...p.flat(3).filter(Boolean))); };
    const change = (name, call) => (e) => attempt(e.currentTarget, async () => again(await api(call, { name })));
    const drop = (name) => {
      let sure = false;
      return h('button.quiet', { onclick: (e) => {
        if (sure) return change(name, 'unfriend')(e);
        sure = true;
        e.target.textContent = 'Tap again to remove';
      } }, 'Remove');
    };
    return [
      form('.join', [h('input', { name: 'name', required: true, maxLength: 20, placeholder: 'Name of a friend', autocapitalize: 'off', autocomplete: 'off', spellcheck: false, 'aria-label': 'Name of a friend' })], 'Add friend', async (f) => {
        const data = await api('befriend', { name: f.get('name') });
        toast(data.became ? `${data.became} is now your friend` : `Request sent to ${data.asked}`);
        again(data);
      }),
      requests.length ? [h('h2', {}, 'Requests'), h('ol.cards', {}, ...requests.map((name) => h('li', {}, h('strong', {}, name), h('div.actions', {}, h('button.primary', { onclick: change(name, 'befriend') }, 'Accept'), h('button.quiet', { onclick: change(name, 'unfriend') }, 'Decline')))))] : null,
      h('h2', {}, 'Your friends'),
      people.length ? h('ol.cards', {}, ...people.map((f) => h('li', {},
        h('div', {}, h('strong', {}, f.name), h('small', {}, f.train ? `${f.train.role === 'guard' ? 'Guard' : 'Driver'} on the ${f.train.service} to ${f.train.to}. Next: ${f.train.next}` : `${f.week.trips} ${f.week.trips === 1 ? 'trip' : 'trips'} this week, ${f.total.trips} in total`)),
        h('div.actions', {}, f.train ? h('button', { onclick: () => onFollow(f.train.code) }, 'Follow train') : null, drop(f.name)))))
        : h('p.hint', {}, 'Add someone by their name. They have to accept before you see each other’s trains and totals.')];
  }

  async function leaders() {
    const { rows, mine, enough } = await api('leaderboard', list);
    const set = (more) => { list = { ...list, ...more }; open('leaders'); };
    const unit = list.by === 'punctual' ? '%' : '';
    const row = (r) => h(`tr${r.me ? '.me' : ''}`, {}, h('td', {}, String(r.place)), h('th', { scope: 'row' }, r.name, r.hidden ? h('small', {}, 'Only you see this row') : null), h('td', {}, `${r.value}${unit}`));
    return [
      h('div.filters', {},
        switches([['week', 'This week'], ['all', 'All time']], list.period, (period) => set({ period }), 'Period'),
        signedIn() ? switches([[false, 'Everyone'], [true, 'Friends']], list.friends, (f) => set({ friends: f }), 'People') : null,
        switches(BOARDS, list.by, (by) => set({ by }), 'Ranked by')),
      rows.length ? h('table.leaders', {}, h('tbody', {}, ...rows.map(row), mine && !rows.some((r) => r.me) ? row(mine) : null)) : h('p.hint', {}, 'Nobody is on this list yet.'),
      list.by === 'punctual' ? h('p.hint', {}, `Share of stations left on time or early, from ${enough} stations on.`) : null];
  }

  async function settings() {
    const { me } = await api('me');
    const option = (key, title, text) => h('label.option', {}, h('input', { type: 'checkbox', checked: me[key], onchange: (e) => attempt(e.target, () => api('settings', { [key]: e.target.checked })) }), h('strong', {}, title), h('span', {}, text));
    return [
      option('listed', 'Show me on the public leaderboard', 'Your name and totals'),
      option('share', 'Friends see my train', 'They can follow it as passengers'),
      h('button', { onclick: async () => { await api('logout').catch(() => {}); setSignedIn(null); open('stats'); } }, 'Sign out'),
      h('h2', {}, 'Change password'),
      form('.fields', [password('Current password', 'old'), password('New password, at least 8 characters', 'password', true)], 'Change password', async (f) => {
        const { token } = await api('password', Object.fromEntries(f));
        setSignedIn({ token, name: me.name });
        toast('Password changed. Other devices are signed out.');
        open('settings');
      }),
      h('h2', {}, 'Delete account'),
      h('p.hint', {}, 'Removes your statistics, friends and the shifts you planned. This cannot be undone.'),
      form('.fields.danger', [password('Your password', 'password')], 'Delete my account', async (f) => {
        await api('remove', Object.fromEntries(f));
        setSignedIn(null);
        toast('Your account is deleted');
        open('stats');
      })];
  }

  open(current);
  return { el, close() { shown = -1; } };
}
