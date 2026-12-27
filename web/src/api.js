import { store } from './dom.js';
import { serverAddress } from './net.js';

// An account belongs to one server, so the sign-in is kept per address.
const all = () => store.get('accounts') ?? {};
export const signedIn = () => all()[serverAddress()] ?? null;
export function setSignedIn(value) {
  const { [serverAddress()]: old, ...rest } = all();
  store.set('accounts', value ? { ...rest, [serverAddress()]: value } : rest);
}

/** Calls the server. Throws an Error with a message for people and a code. */
export async function api(name, body = {}) {
  const fail = (message, code) => Object.assign(new Error(message), { code });
  if (!serverAddress()) throw fail('Set the address of your server first.', 'address');
  const token = signedIn()?.token;
  let res;
  let data;
  try {
    res = await fetch(`${serverAddress()}/api/${name}`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      // A sleeping server needs up to a minute to wake.
      body: JSON.stringify(body), signal: AbortSignal.timeout(70_000),
    });
    data = await res.json();
  } catch {
    throw res && !res.ok ? fail('The server does not know this. It may need an update.', 'old') : fail('The server cannot be reached. Check your connection.', 'offline');
  }
  if (res.ok) return data;
  if (data.code === 'signed_out') setSignedIn(null);
  throw fail(data.message ?? 'That did not work.', data.code);
}
