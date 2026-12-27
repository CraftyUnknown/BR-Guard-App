import { TicketTracker } from './ticket.js';

const TICKET = ['type', 'from', 'to', 'date', 'until', 'kind', 'discount'];
const CARD = ['card', 'cardUntil'];
const differ = (keys, a, b) => keys.some((k) => a[k] && b[k] && a[k] !== b[k]);

/**
 * Which of two pictures of a ticket to keep: the one with more of its details on it, so that all can be marked.
 * old, shot: { fields, boxes }; known: the ticket as read from all pictures so far.
 */
export function betterShot(old, shot, known) {
  const keys = [...TICKET, ...CARD];
  if (!old || differ(keys, old.fields, known)) return shot; // the other one is of another ticket
  if (differ(keys, shot.fields, known)) return old; // misread, or blurred
  return shot.boxes.length > old.boxes.length ? shot : old;
}

/** The pictures to keep for a checked ticket: one that shows it, and another if that shows more of the fourthcard. */
export function shotsFor({ ticket, card }, fields) {
  const shown = new Set(ticket?.boxes.map((b) => b.key));
  return [ticket, fields.card && card?.boxes.some((b) => CARD.includes(b.key) && !shown.has(b.key)) ? card : null].filter(Boolean);
}

/**
 * Checks tickets in the guard's order: first the ticket, then the fourthcard if the ticket lists
 * one, then whether the passenger sits in first class if the ticket is for it. The ticket is
 * remembered while the camera moves on to the card. judge(fields) is validateTicket.
 */
export class TicketScan {
  constructor(judge) {
    this.judge = judge;
    this.reset();
  }

  reset() {
    this.tracker = new TicketTracker();
    this.cards = new TicketTracker();
    this.ticket = null; // the ticket whose fourthcard is wanted
    this.asking = null; // all is fine so far, and the guard is asked about first class
    this.settled = null; // the answer, once there is one
    this.last = '';
    this.others = 0;
    this.empty = 0;
  }

  /** True while the ticket has been read and its fourthcard is still to come. */
  get wantsCard() {
    return !!this.ticket && !this.settled && !this.asking;
  }

  get wantsClass() {
    return !!this.asking && !this.settled;
  }

  /**
   * One more picture. Returns { fields, result, firm }; firm: clear enough to act on.
   * sure: this picture alone can be trusted.
   */
  add(fields, sure = false) {
    if (!this.ticket) {
      const all = this.tracker.add(fields, sure);
      const answer = this.answer(all, sure);
      if (answer.firm && (answer.result.needsCard || answer.result.needsClass)) {
        this.ticket = all;
        this.last = '';
        if (answer.result.needsClass) this.asking = answer;
      }
      return answer;
    }

    // Once answered, another card (or one after "No Fourthcard") is a new passenger's as well.
    const old = (this.settled ?? this.asking)?.fields;
    const next = differ(TICKET, fields, this.ticket) || (old && (differ(CARD, fields, old) || (old.noCard && !!fields.card)));
    if (next) {
      // Another ticket, not a misread: it was sure, or two pictures say so.
      if (sure || ++this.others >= 2) {
        this.reset();
        return this.add(fields, sure);
      }
      return this.now();
    }
    this.others = 0;

    if (this.settled) {
      this.empty = Object.keys(fields).length ? 0 : this.empty + 1;
      if (this.empty < 2) return this.settled;
      this.reset();
      return this.add(fields, sure);
    }

    if (this.asking) return this.asking;

    const { card, cardUntil } = fields;
    if (card || cardUntil) this.cards.add({ ...(card && { card }), ...(cardUntil && { cardUntil }) }, sure);
    const answer = this.now(sure);
    if (answer.firm && ['valid', 'invalid'].includes(answer.result.status)) this.settled = answer;
    if (answer.firm && answer.result.needsClass) this.asking = answer;
    return answer;
  }

  /** The passenger has none. */
  noCard() {
    if (!this.wantsCard) return null;
    const fields = { ...this.ticket, noCard: true };
    this.settled = { fields, result: this.judge(fields), firm: true };
    return this.settled;
  }

  /** Whether the passenger sits in first class. */
  inFirst(yes) {
    if (!this.wantsClass) return null;
    const fields = { ...this.asking.fields, inFirst: yes };
    this.settled = { fields, result: this.judge(fields), firm: true };
    return this.settled;
  }

  /** The answer again, after something it depends on has changed. */
  again() {
    if (this.settled) {
      const result = this.judge(this.settled.fields);
      // Checked in first class, and only then was that switched off: no question about it now.
      if (!result.needsClass) this.settled = { ...this.settled, result };
    }
    else if (this.asking) {
      const result = this.judge(this.asking.fields);
      if (result.needsClass) this.asking = { ...this.asking, result };
      else this.settled = { ...this.asking, result };
    }
    if (this.ticket) {
      const answer = this.now();
      // Declined now, whatever fourthcard would have followed.
      if (!this.settled && !this.asking && answer.result.status === 'invalid') this.settled = { ...answer, firm: true };
      return this.settled ?? answer;
    }
    return { fields: this.tracker.fields, result: this.judge(this.tracker.fields), firm: true };
  }

  now(sure = false) {
    if (this.settled || this.asking) return this.settled ?? this.asking;
    const seen = this.cards.fields;
    return this.answer(seen.card ? { ...this.ticket, ...seen } : this.ticket, sure);
  }

  /** A clear picture counts at once; otherwise two in a row must agree. */
  answer(fields, sure) {
    const result = this.judge(fields);
    const signature = JSON.stringify(result);
    const plain = result.status === 'reading' || (result.status === 'check' && !result.needsClass && (!result.needsCard || !!this.ticket));
    const firm = plain || sure || signature === this.last;
    this.last = signature;
    return { fields, result, firm };
  }
}
