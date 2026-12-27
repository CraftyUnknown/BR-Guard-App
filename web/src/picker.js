import { searchNames } from '../../shared/search.js';
import { h } from './dom.js';

let count = 0;

/** A dropdown with a search field. Returns { el, close, isOpen }; el.querySelector('button') opens it. */
export function picker({ names, value = null, label, placeholder, onPick }) {
  const id = `picker-${++count}`;
  let found = [];
  let at = -1; // marked with the arrow keys
  const text = h('span', {}, value ?? placeholder);
  const button = h('button.picker-button', { type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': `${label}: ${value ?? 'none chosen'}`, onclick: () => (panel.hidden ? open() : close(true)) }, text);
  const search = h('input', {
    type: 'search', placeholder: `Search ${names.length} stations`, maxLength: 40, autocomplete: 'off', spellcheck: false, enterKeyHint: 'done',
    role: 'combobox', 'aria-label': `Search: ${label}`, 'aria-expanded': 'true', 'aria-controls': id, 'aria-autocomplete': 'list',
    oninput: () => { fill(); mark(search.value.trim() && found.length ? 0 : -1); },
    onkeydown: (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') mark(Math.min(found.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1))));
      else if (e.key === 'Enter') { if (found[at]) pick(found[at]); }
      else if (e.key === 'Tab') return close();
      else return;
      e.preventDefault();
    },
  });
  const list = h('ul', { id, role: 'listbox', 'aria-label': label });
  const panel = h('div.picker-panel', { hidden: true }, search, list);
  const el = h('div.picker', { onkeydown: (e) => { if (e.key === 'Escape' && !panel.hidden) { e.preventDefault(); close(true); } } }, button, panel);

  function fill() {
    found = searchNames(names, search.value);
    at = -1;
    search.removeAttribute('aria-activedescendant');
    list.replaceChildren(...(found.length ? found.map((name, i) => h('li', { id: `${id}-${i}`, role: 'option', 'aria-selected': String(name === value), onclick: () => pick(name) }, name)) : [h('li.none', { role: 'presentation' }, 'No station with this name')]));
    list.scrollTop = 0;
  }
  function mark(i) {
    list.children[at]?.classList.remove('marked');
    at = i;
    if (!found[i]) return;
    list.children[i].classList.add('marked');
    list.children[i].scrollIntoView({ block: 'nearest' });
    search.setAttribute('aria-activedescendant', `${id}-${i}`);
  }
  function pick(name) {
    value = name;
    text.textContent = name;
    button.setAttribute('aria-label', `${label}: ${name}`);
    close(true);
    onPick(name);
  }
  /** Keeps the list above the keyboard of a phone. */
  const fit = () => {
    const view = window.visualViewport;
    const bottom = view ? view.offsetTop + view.height : innerHeight;
    panel.style.maxHeight = `${Math.min(440, Math.max(170, bottom - panel.getBoundingClientRect().top - 12))}px`;
  };
  const outside = (e) => el.contains(e.target) || close();
  function open() {
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    search.value = '';
    fill();
    fit();
    dispatchEvent(new Event('steps'));
    search.focus();
    if (found.includes(value)) mark(found.indexOf(value));
    document.addEventListener('pointerdown', outside);
    window.visualViewport?.addEventListener('resize', fit);
  }
  function close(back = false) {
    if (panel.hidden) return;
    panel.hidden = true;
    dispatchEvent(new Event('steps'));
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside);
    window.visualViewport?.removeEventListener('resize', fit);
    if (back) button.focus();
  }
  return { el, close, isOpen: () => !panel.hidden };
}
