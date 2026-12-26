import { Capacitor, registerPlugin } from '@capacitor/core';
import { toast } from './dom.js';
import { isApp, serverAddress } from './net.js';
import { setSetting, settings } from './settings.js';

const Companion = Capacitor.isPluginAvailable('Companion') ? registerPlugin('Companion') : null;
const canPush = !isApp && window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const canNotify = !!Companion || canPush;

const keyBytes = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function subscription() {
  const worker = await navigator.serviceWorker.register('./sw.js');
  await navigator.serviceWorker.ready;
  const res = await fetch(`${serverAddress()}/push-key`);
  if (!res.ok) throw new Error(`No key: ${res.status}`);
  const key = keyBytes(await res.text());
  const current = await worker.pushManager.getSubscription();
  const old = current && new Uint8Array(current.options.applicationServerKey ?? []);
  // A subscription only works with the server it was made for.
  if (current && old.length === key.length && old.every((b, i) => b === key[i])) return current;
  await current?.unsubscribe();
  return worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

/** Call from a tap: asks for permission. Resolves to whether notifications are on. */
export async function allowNotifications() {
  try {
    const state = Companion ? (await Companion.requestPermissions()).notifications : await Notification.requestPermission();
    if (state === 'granted') return true;
    toast('Notifications are blocked. Allow them in your phone’s or browser’s settings.', 'bad', 7000);
  } catch (err) {
    console.error(err);
    toast('Notifications could not be turned on.', 'bad');
  }
  return false;
}

/** Tells the server where to reach this browser, or that it should stop. The app needs no such address. */
export async function registerPush(act) {
  if (!canPush) return;
  if (!settings().notify) return void act({ type: 'push', sub: null });
  try {
    const sub = await subscription();
    act({ type: 'push', sub: sub.toJSON(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, countdown: settings().countdown });
  } catch (err) {
    console.error(err);
    setSetting('notify', false);
    toast('Notifications could not be turned on in this browser.', 'bad');
  }
}

let shown = null;
/** Android: a lasting notification keeps the connection to the room open in the background. */
export function keepRunning(title, text) {
  if (!Companion) return;
  const now = settings().notify && title ? JSON.stringify([title, text]) : null;
  if (now === shown) return;
  shown = now;
  (now ? Companion.start({ title, text }) : Companion.stop()).catch(console.error);
}

/** Android: shows a notification if the app is not in front. Browsers get theirs from the server. */
export function notifyHere(title, text, tag) {
  if (Companion && settings().notify && document.hidden) Companion.notify({ title, text, tag }).catch(console.error);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  Companion?.clear().catch(console.error);
  if (canPush) navigator.serviceWorker.getRegistration().then((w) => w?.getNotifications()).then((all) => all?.forEach((n) => n.close())).catch(() => {});
});

/** Reads a text aloud, if that is switched on. */
export function speak(text) {
  if (!settings().speak) return;
  if (Companion) return void Companion.speak({ text }).catch(console.error);
  if (!('speechSynthesis' in window)) return;
  const words = new SpeechSynthesisUtterance(text);
  words.lang = 'en-GB';
  words.voice = speechSynthesis.getVoices().find((v) => v.lang === 'en-GB') ?? null;
  speechSynthesis.speak(words);
}
export const canSpeak = !!Companion || 'speechSynthesis' in window;
