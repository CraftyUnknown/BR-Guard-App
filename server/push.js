import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { generateVAPIDKeys, sendNotification } from 'web-push';

// Browsers name the address to send to, so only the browser makers' own services are accepted.
const SERVICES = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.notify\.windows\.com$/];

/** A subscription as sent by a browser, reduced to what is needed, or null if it is not one. */
export function cleanSubscription(sub) {
  try {
    const url = new URL(sub.endpoint);
    if (url.protocol !== 'https:' || url.port || !SERVICES.some((s) => s.test(url.hostname)) || url.href.length > 1000) return null;
    const { p256dh, auth } = sub.keys;
    if (![p256dh, auth].every((k) => typeof k === 'string' && /^[\w-]{10,200}=*$/.test(k))) return null;
    return { endpoint: url.href, keys: { p256dh, auth } };
  } catch {
    return null;
  }
}

/** Notifications for browsers that are closed or in the background. */
export class Push {
  /** file: where the keys are kept, so that subscriptions survive a restart. */
  constructor({ file = null, send = sendNotification } = {}) {
    this.send = send;
    let keys = process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY ? { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY } : null;
    if (!keys && file && existsSync(file)) {
      try {
        keys = JSON.parse(readFileSync(file, 'utf8'));
      } catch (err) {
        console.error('Could not read the push keys:', err.message);
      }
    }
    if (!keys) {
      keys = generateVAPIDKeys();
      try {
        if (file) {
          mkdirSync(path.dirname(file), { recursive: true });
          writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
        }
      } catch (err) {
        console.error('Could not save the push keys:', err.message);
      }
    }
    this.publicKey = keys.publicKey;
    // Push services want a way to reach whoever runs the server; the website's address will do.
    this.vapidDetails = { subject: process.env.RENDER_EXTERNAL_URL || 'https://example.com', ...keys };
  }

  /** Returns false when the subscription no longer exists. */
  async notify(sub, message) {
    try {
      await this.send(sub, JSON.stringify(message), { vapidDetails: this.vapidDetails, TTL: 120, urgency: 'high', timeout: 10_000 });
      return true;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) return false;
      console.error('Notification failed:', err.statusCode ?? err.message);
      return true;
    }
  }
}
