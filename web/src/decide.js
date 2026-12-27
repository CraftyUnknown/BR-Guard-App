import { DECLINE } from '../../shared/auto.js';
import { h, openDialog } from './dom.js';

let open = null;

/** A ticket the computer does not answer by itself: the guard decides here, and the computer clicks it. ask: see cleanAsk, or null once it has gone. */
export function askGuard(ask, act) {
  open?.close();
  if (!ask) return;
  navigator.vibrate?.([80, 60, 80]);
  const dialog = openDialog((close) => {
    const decide = (answer) => { act({ type: 'decide', id: ask.id, ...answer }); close(); };
    const reasons = [...ask.reasons].sort((a, b) => (b === ask.likely) - (a === ask.likely));
    return [
      h('h2', {}, 'Left for you'),
      h('p', {}, ask.why),
      ask.type || ask.from ? h('p.hint', {}, [ask.type, ask.from && ask.to ? `${ask.from} to ${ask.to}` : null].filter(Boolean).join(', ')) : null,
      ask.accept ? h('button.primary', { onclick: () => decide({ accept: true }) }, 'Accept ticket') : null,
      reasons.length ? h('h3', {}, 'Decline because of') : null,
      reasons.length ? h('div.decline', { role: 'group', 'aria-label': 'Decline because of' }, ...reasons.map((key) => h(`button${key === ask.likely ? '.likely' : ''}`, { onclick: () => decide({ reason: key }) }, DECLINE[key]))) : null,
      h('button.quiet', { onclick: close }, 'I’ll click it myself'),
    ];
  }, 'sheet');
  open = dialog;
  dialog.addEventListener('close', () => { if (open === dialog) open = null; });
}
