import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { h } from './dom.js';
import { isApp } from './net.js';

/** Shares a picture where the device can, else saves it. Returns 'shared', 'saved' or 'cancelled'. */
export async function sharePicture(canvas, name, title) {
  const cancelled = (err) => err?.name === 'AbortError' || /cancel/i.test(err?.message ?? '');
  if (isApp) {
    const { uri } = await Filesystem.writeFile({ path: name, data: canvas.toDataURL('image/png').split(',')[1], directory: Directory.Cache });
    try {
      await Share.share({ title, files: [uri] });
      return 'shared';
    } catch (err) {
      if (cancelled(err)) return 'cancelled';
      throw err;
    }
  }
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  const file = new File([blob], name, { type: 'image/png' });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ title, files: [file] });
      return 'shared';
    } catch (err) {
      if (cancelled(err)) return 'cancelled';
    }
  }
  const url = URL.createObjectURL(blob);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'saved';
}
