const CHAT_MS = 60_000;

/**
 * Decides whether a key press is the guard's signal to depart. Z and Y both count, because
 * they swap places between English and German keyboards. Nothing about other keys is kept,
 * except whether the game's chat was just opened: letters typed there are not a signal.
 */
export class SignalKeys {
  constructor(now = Date.now) {
    this.now = now;
    this.down = null;
    this.chatSince = null;
  }

  /** key: 'signal' (Z or Y), 'chat' (slash), 'end' (Enter or Escape) or null for any other. */
  press(key, { inGame, modified = false }) {
    if (key === 'end') this.chatSince = null;
    if (!inGame) return false;
    if (key === 'chat') this.chatSince = this.now();
    if (key !== 'signal') return false;
    const held = this.down; // a held key repeats
    this.down = true;
    const chatting = this.chatSince !== null && this.now() - this.chatSince < CHAT_MS;
    return !held && !modified && !chatting;
  }

  release(key) {
    if (key === 'signal') this.down = null;
  }

  /** Clicking into the game leaves its chat. */
  click() {
    this.chatSince = null;
  }
}
