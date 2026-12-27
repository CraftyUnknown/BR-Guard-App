/**
 * Makes the back button of the browser or phone do what the page's own Back does. For every step
 * away from the start screen there is one entry in the browser's history; the address stays the same.
 */
let steps = () => [];
let depth = 0; // entries of ours before the current one
let returning = null; // waiting for the browser to have gone back
let queued = false;

/** The page's steps, first to last, each a function that undoes it, with the open windows on top. */
const all = () => [...steps(), ...[...document.querySelectorAll('dialog[open]')].map((d) => () => d.close()),
  // The guard's popup is only gone once it has been acknowledged.
  ...(document.querySelector('.alert') ? [() => {}] : [])];

function match() {
  queued = false;
  if (returning) return;
  const wanted = all().length;
  while (depth < wanted) history.pushState({ depth: ++depth }, '');
  if (depth > wanted) {
    // Something was closed on the page itself. In case the browser never answers, carry on.
    returning = setTimeout(() => { returning = null; }, 1000);
    history.go(wanted - depth);
  }
}

/** Call after anything was opened or closed. */
export function stepsChanged() {
  if (queued) return;
  queued = true;
  setTimeout(match); // closing one window to open the next is no step
}

addEventListener('popstate', (e) => {
  const now = e.state?.depth ?? 0;
  if (returning) {
    clearTimeout(returning);
    returning = null;
  } else {
    for (let i = now; i < depth; i++) all().at(-1)?.();
  }
  depth = now;
  stepsChanged();
});
addEventListener('steps', stepsChanged);

export function followBack(getSteps) {
  steps = getSteps;
  history.scrollRestoration = 'manual';
  depth = history.state?.depth ?? 0; // left over from before a reload
  stepsChanged();
}
