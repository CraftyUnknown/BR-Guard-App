import { SERVICE_TYPES, mergeStops } from '../../shared/timetable.js';
import { fillStations, knownNames } from '../../shared/stations.js';
import { nextCall } from '../../shared/calls.js';
import { formatTime, parseTime } from '../../shared/time.js';
import { h, store, toast } from './dom.js';
import { readTimetable, warmUp } from './ocr.js';

// Every station of the network map, plus any other name you confirmed, helps the reader with
// names that are crossed out.
const knownStations = () => knownNames(store.get('stations') ?? []);
const remember = (names) => store.set('stations', [...new Set([...names, ...(store.get('stations') ?? [])])].slice(0, 300));

/** Timetable form, used both to create a room and to edit it later. */
export function setupScreen({ heading, submitLabel, initial, onCancel, onSubmit, listable = false }) {
  let stops = initial?.stops.map((s) => ({ ...s })) ?? [];
  let next = initial?.next ?? 0;
  let nextPicked = false;
  const service = h('select', { id: 'service', required: true },
    h('option', { value: '' }, 'Choose a service type'),
    ...SERVICE_TYPES.map((s) => h('option', { value: s, selected: s === initial?.service }, s)),
  );
  const status = h('p.status', { role: 'status' });
  const list = h('ol.edit-stops');
  const byHand = h('button.quiet', { type: 'button', onclick: () => { review.hidden = false; stops.push({ name: '', time: null }, { name: '', time: null }); draw(); } }, 'Enter it by hand');
  const listed = listable ? h('input', { type: 'checkbox', checked: store.get('listed') === true }) : null;
  const review = h('section', { hidden: !stops.length });

  const picker = (label, capture, cls = '') => {
    const input = h('input', { type: 'file', accept: 'image/*', capture, onchange: () => read(input) });
    return h(`label.button${cls}`, {}, label, input);
  };

  async function read(input) {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    status.className = 'status busy';
    status.textContent = 'Reading the timetable';
    try {
      const found = fillStations(await readTimetable(file, knownStations()), knownStations());
      if (!found.length) {
        status.className = 'status bad';
        status.textContent = 'No stations found. Open the Schedule panel in the game, fill the picture with it and try again, or add stations by hand.';
        review.hidden = false;
        return;
      }
      const fresh = !stops.length;
      // A second picture can name the neighbours, which makes the rest clearer.
      stops = fresh ? found : fillStations(mergeStops(stops, found), knownStations());
      if (fresh) next = Math.max(0, found.findIndex((s) => !s.called && !s.pass));
      const gaps = stops.filter((s) => !s.name || s.time === null).length;
      const unsure = stops.filter((s) => s.name && s.suggestions && s.read === undefined).length;
      status.className = gaps || unsure ? 'status bad' : 'status';
      status.textContent = unsure && !gaps ? `Found ${stops.length} stations. ${unsure} ${unsure > 1 ? 'are' : 'is'} not a known station. Pick a suggestion or correct the name.` : gaps ? `Found ${stops.length} stations. ${gaps} still need a name or time.` : `Found ${stops.length} stations. Check them before you continue.`;
      review.hidden = false;
      draw();
    } catch (err) {
      console.error(err);
      status.className = 'status bad';
      status.textContent = 'That picture could not be read. Try another one, or add stations by hand.';
      review.hidden = false;
    }
  }

  function draw() {
    byHand.hidden = stops.length > 0;
    list.replaceChildren(
      ...stops.map((s, i) =>
        h('li', {},
          h('label.next-pick', { title: 'Next station' },
            h('input', { type: 'radio', name: 'next', disabled: s.pass === true, checked: i === next, 'aria-label': `${s.name || 'This station'} is next`, onchange: () => { next = i; nextPicked = true; } }),
          ),
          h('input.time', { value: s.time === null ? '' : formatTime(s.time), placeholder: '00:00', inputMode: 'numeric', maxLength: 5, 'aria-label': 'Departure time', className: s.time === null ? 'time missing' : 'time',
            oninput: (e) => {
              // Phone number pads have no colon, so 1656 is accepted too.
              s.time = parseTime(e.target.value.replace(/^(\d{1,2})(\d{2})$/, '$1:$2'));
              s.byHand = true;
              e.target.classList.toggle('missing', s.time === null);
            },
            onblur: (e) => s.time !== null && (e.target.value = formatTime(s.time)),
          }),
          h('input.name', { value: s.name, placeholder: 'Station name', maxLength: 40, 'aria-label': 'Station name', list: 'stations', className: s.suggestions && s.read === undefined ? 'name missing' : 'name',
            oninput: (e) => {
              s.name = e.target.value;
              // Typed by hand: nothing to suggest any more.
              delete s.suggestions;
              delete s.read;
              e.target.classList.remove('missing');
              e.target.closest('li').querySelector('.suggest')?.remove();
            } }),
          s.pass || s.passed ? h('label.passes', {},
            h('input', { type: 'checkbox', checked: s.pass, onchange: (e) => { s.pass = e.target.checked; s.passed = true; if (next === i && s.pass) next = Math.min(nextCall(stops, i), stops.length - 1); draw(); } }), 'Passes without stopping') : null,
          // Only stops that have one on the driver's timetable; emptying it removes it.
          Number.isInteger(s.arrival) ? h('label.arrival', {}, 'Arrives',
            h('input.time', { value: formatTime(s.arrival), inputMode: 'numeric', maxLength: 5, 'aria-label': `Arrival time at ${s.name || 'this station'}`,
              oninput: (e) => (s.arrival = parseTime(e.target.value.replace(/^(\d{1,2})(\d{2})$/, '$1:$2'))),
            })) : null,
          s.suggestions && (s.read !== undefined || s.suggestions.length) ? h('div.suggest', {},
            h('span', {}, s.read ? `Read as “${s.read}”` : s.read === '' ? 'Not legible, filled in from the map' : s.name ? 'Did you mean' : 'Maybe'),
            ...s.suggestions.map((name) => h('button', { type: 'button', onclick: () => { s.name = name; delete s.suggestions; delete s.read; draw(); } }, name))) : null,
          h('button.quiet', { type: 'button', 'aria-label': `Remove ${s.name || 'station'}`, onclick: () => { stops.splice(i, 1); if (next > i || next >= stops.length) next = Math.max(0, next - 1); draw(); } }, '✕'),
        ),
      ),
    );
  }

  review.append(
    h('h2', {}, 'Stations'),
    h('p.hint', {}, 'Mark the next station with the dot on the left. Where the train only passes, there is no choice. Fix anything that was misread. Times here are as shown in the game; the room converts them to your time zone.'),
    list,
    h('datalist', { id: 'stations' }, ...knownStations().map((s) => h('option', { value: s }))),
    h('button.quiet', { type: 'button', onclick: () => { stops.push({ name: '', time: null }); draw(); list.lastChild.querySelector('.name').focus(); } }, 'Add a station'),
  );
  draw();
  warmUp();

  return h('form.setup', {
      onsubmit: (e) => {
        e.preventDefault();
        const clean = stops.map((s) => ({ name: s.name.trim(), time: s.time, platform: s.platform ?? null, arrival: s.arrival ?? null, pass: s.pass === true, ...(s.byHand && { byHand: true }) }));
        const bad = clean.find((s) => !s.name || s.time === null);
        if (clean.filter((s) => !s.pass).length < 2) return toast('Add at least two stations first.', 'bad');
        if (bad) return toast(bad.name ? `${bad.name} needs a departure time.` : 'Every station needs a name.', 'bad');
        remember(clean.map((s) => s.name));
        if (listed) store.set('listed', listed.checked);
        onSubmit({ service: service.value, stops: clean, next, ...(nextPicked && { nextPicked }), ...(listed && { listed: listed.checked }) });
      },
    },
    h('header', {}, h('button.quiet', { type: 'button', onclick: onCancel }, 'Back'), h('h1', {}, heading)),
    h('section', {},
      h('h2', {}, 'Timetable'),
      h('p.hint', {}, 'Open Schedule in the game, or the timetable on the driver’s screen, then photograph it or choose a screenshot. Long timetables: add a second picture after scrolling.'),
      h('div.actions', {}, picker('Take a picture', 'environment', '.primary'), picker('Choose a screenshot')),
      status,
      byHand,
    ),
    review,
    h('section', {}, h('label', { htmlFor: 'service' }, h('h2', {}, 'Service type')), service),
    listed ? h('label.option', {}, listed, h('strong', {}, 'Show this train on departure boards'), h('span', {}, 'Anyone can then see its times and platforms at each station, without the room code or names')) : null,
    h('button.primary.wide', { type: 'submit' }, submitLabel),
  );
}
