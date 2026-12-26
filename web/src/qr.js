import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { h, openDialog, toast } from './dom.js';
import { serverAddress } from './net.js';

/**
 * Dialog that looks for a QR code. parse(text) returns a value or null; done(value) returns true
 * to close. children(submit) builds what stands below the camera.
 */
export function openQrScanner({ title, hint, blocked, parse, done, children = () => [] }) {
  let stream = null;
  let running = true;
  const video = h('video.qr-video', { playsInline: true, muted: true, autoplay: true });
  const note = h('p.hint', {}, hint);
  const finish = (value) => {
    if (done(value)) dialog.close();
  };
  const dialog = openDialog((close) => [h('h2', {}, title), note, video, ...children(finish), h('button.quiet', { type: 'button', onclick: close }, 'Close')], 'sheet');
  dialog.addEventListener('close', () => {
    running = false;
    stream?.getTracks().forEach((t) => t.stop());
  });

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
        const value = parse(jsQR(data, width, height)?.data ?? '');
        if (value) return finish(value);
        await new Promise((r) => setTimeout(r, 150));
      }
    } catch {
      video.hidden = true;
      note.textContent = blocked;
    }
  })();
}

/** The room in a scanned link (https://server/?room=CODE): { code, origin }, or null. */
export function roomLink(text) {
  try {
    const url = new URL(text.trim());
    const code = url.searchParams.get('room')?.toUpperCase();
    return /^[A-Z2-9]{5}$/.test(code ?? '') ? { code, origin: url.origin } : null;
  } catch {
    return null;
  }
}

/** Scans the code another person shows with “Room code”. */
export function scanRoom(use) {
  openQrScanner({
    title: 'Scan room code',
    hint: 'Someone in the room taps the room code at the top left. Point the camera at the code on their screen.',
    blocked: 'The camera is not available here. Type the room code instead.',
    parse: roomLink,
    done: ({ code, origin }) => {
      if (origin !== serverAddress()) toast(`That room is on another server: ${origin}. Set it as your server first.`, 'bad', 8000);
      else use(code);
      return true;
    },
  });
}

export async function showRoomCode(code, share) {
  const svg = await QRCode.toString(`${serverAddress()}/?room=${code}`, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
  openDialog((close) => [
    h('h2', {}, `Room ${code}`),
    h('img.qr', { src: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`, alt: `QR code to join room ${code}` }),
    h('p', {}, 'Scan this with “Scan room code” in BR Guard or with a phone’s camera, then choose a role.'),
    h('div.stack', {}, h('button.primary', { onclick: () => share(code) }, 'Share link'), h('button.quiet', { onclick: close }, 'Close')),
  ], 'sheet');
}
