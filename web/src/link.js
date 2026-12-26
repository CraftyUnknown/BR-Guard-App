import { h, toast } from './dom.js';
import { openQrScanner } from './qr.js';

/** Accepts a scanned link (https://server/?link=CODE) or a typed code. */
export function linkCode(text) {
  const t = text.trim();
  try {
    return new URL(t).searchParams.get('link')?.toUpperCase() ?? null;
  } catch {
    return /^[0-9a-f]{10}$/i.test(t) ? t.toUpperCase() : null;
  }
}

/** Scans the QR code shown by BR Guard Desktop. */
export function openLinkDialog(act, guard = true) {
  const input = h('input', { placeholder: 'Code under the QR', maxLength: 10, autocapitalize: 'characters', autocomplete: 'off', spellcheck: false, 'aria-label': 'Computer code', required: true });
  openQrScanner({
    title: 'Link PC',
    hint: `Open BR Guard Desktop on the computer you play on, then point the camera at its code. It can then ${guard ? 'check tickets on that screen' : 'read your next station, delay and platform from that screen'}.`,
    blocked: 'The camera is not available here. Type the code shown under the QR on the computer.',
    parse: linkCode,
    done: (code) => act({ type: 'link', code }),
    children: (finish) => [
      h('form.custom', { onsubmit: (e) => { e.preventDefault(); const c = linkCode(input.value); c ? finish(c) : toast('That is not a computer code.', 'bad'); } }, input, h('button', {}, 'Link')),
    ],
  });
}
