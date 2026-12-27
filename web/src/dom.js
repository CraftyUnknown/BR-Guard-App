/** h('button.primary', { onclick }, 'Text', child) */
export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export function toast(text, kind = 'info', ms = 4000) {
  const el = h(`div.toast.${kind}`, {}, text);
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), ms);
}

/** Opens a modal; build(close) returns its content. */
export function openDialog(build, className = '') {
  const dialog = h('dialog', { className });
  const close = () => dialog.close();
  dialog.append(...[build(close)].flat().filter(Boolean));
  dialog.addEventListener('close', () => { dialog.remove(); dispatchEvent(new Event('steps')); });
  dialog.addEventListener('click', (e) => e.target === dialog && close());
  document.body.append(dialog);
  dialog.showModal();
  dispatchEvent(new Event('steps')); // see back.js
  return dialog;
}

export const store = {
  get(key) {
    try {
      return JSON.parse(localStorage.getItem(`brguard:${key}`));
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      if (value === null) localStorage.removeItem(`brguard:${key}`);
      else localStorage.setItem(`brguard:${key}`, JSON.stringify(value));
    } catch {
      /* private browsing: carry on without saving */
    }
  },
};
