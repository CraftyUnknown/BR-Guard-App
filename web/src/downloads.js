import { h } from './dom.js';

const APPS = [
  ['android', 'Android app', 'APK file'],
  ['windows', 'Windows app', 'For your gaming PC'],
];

/** Download buttons for the website. Asks the site's own server which apps have been released. */
export function downloadSection() {
  const row = h('div.download-row');
  const note = h('p.hint', { role: 'status' });
  const draw = (ready) =>
    row.replaceChildren(...APPS.map(([key, title, text]) => {
      const inner = [h('strong', {}, title), h('span', {}, ready[key] ? text : 'Not available yet')];
      return ready[key] ? h('a.download', { href: `${location.origin}/download/${key}` }, ...inner) : h('div.download.off', {}, ...inner);
    }));
  draw({});
  fetch('/downloads.json')
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error(res.status))))
    .then((ready) => {
      draw(ready);
      if (ready.version) note.textContent = `Version ${ready.version.replace(/^v/, '')}`;
    })
    .catch(() => (note.textContent = 'Downloads cannot be reached right now.'));
  return h('section.downloads', {}, h('h2', {}, 'Get the apps'), row, note);
}
