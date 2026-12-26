import jsQR from 'jsqr';
import { h, openDialog, toast } from './dom.js';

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
  let stream = null;
  let running = true;
  const video = h('video.qr-video', { playsInline: true, muted: true, autoplay: true });
  const input = h('input', { placeholder: 'Code under the QR', maxLength: 10, autocapitalize: 'characters', autocomplete: 'off', spellcheck: false, 'aria-label': 'Computer code', required: true });
  const note = h('p.hint', {}, `Open BR Guard Desktop on the computer you play on, then point the camera at its code. It can then ${guard ? 'check tickets on that screen' : 'read your next station, delay and platform from that screen'}.`);

  const dialog = openDialog((close) => [
    h('h2', {}, 'Link PC'),
    note,
    video,
    h('form.custom', { onsubmit: (e) => { e.preventDefault(); const c = linkCode(input.value); c ? finish(c) : toast('That is not a computer code.', 'bad'); } }, input, h('button', {}, 'Link')),
    h('button.quiet', { type: 'button', onclick: close }, 'Close'),
  ], 'sheet');
  dialog.addEventListener('close', () => {
    running = false;
    stream?.getTracks().forEach((t) => t.stop());
  });
  const finish = (code) => {
    if (act({ type: 'link', code })) dialog.close();
  };

  (async () => {
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } });
      if (!running) return media.getTracks().forEach((t) => t.stop());
      stream = media;
      video.srcObject = media;
      await video.play();
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      while (running) {
        const k = Math.min(1, 800 / video.videoWidth);
        canvas.width = video.videoWidth * k;
        canvas.height = video.videoHeight * k;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = linkCode(jsQR(data, width, height)?.data ?? '');
        if (code) return finish(code);
        await new Promise((r) => setTimeout(r, 150));
      }
    } catch {
      video.hidden = true;
      note.textContent = 'The camera is not available here. Type the code shown under the QR on the computer.';
    }
  })();
}
