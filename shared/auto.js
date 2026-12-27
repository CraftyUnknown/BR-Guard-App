/**
 * Decides which click, if any, a ticket on screen calls for.
 * Nothing is clicked unless the game's Accept Ticket button is visible, the matching option is
 * switched on, and the verdict is certain. Anything doubtful is left to the guard.
 */
export function chooseClick(read, verdict, config) {
  const { fields, boxes, accept } = read;
  if (!accept) return null;
  if (verdict.status === 'valid') return config.accept ? { action: 'accept', box: accept, text: 'Accepted ticket' } : null;
  if (verdict.status === 'invalid') {
    if (!config.reject) return null;
    for (const [i, key] of verdict.wrong.entries()) {
      // A card that was shown to the phone is not on this screen; its line on the ticket is.
      const target = boxes.find((b) => b.key === key) ?? (['card', 'cardUntil'].includes(key) ? boxes.find((b) => b.key === 'discount') : key === 'until' ? boxes.find((b) => b.key === 'date') : undefined);
      if (target) return { action: 'reject', box: target, text: `Rejected: ${verdict.reasons[i]}` };
    }
    return null;
  }
  const smartcard = boxes.find((b) => b.key === 'smartcard');
  if (fields.smartcardSeen && !fields.kind && smartcard) return config.smartcard ? { action: 'smartcard', box: smartcard, text: 'Scanned smartcard' } : null;
  return null;
}

/** What the guard told the phone, or it saw of the fourthcard, added to what the computer reads from its screen. */
export function withPhone(fields, { card = null, first = null } = {}) {
  const known = withCard(fields, card);
  return typeof first === 'boolean' && fields.class === 'First' ? { ...known, inFirst: first } : known;
}

function withCard(fields, card) {
  if (!card || !fields.discount) return fields;
  if (card === 'none') return { ...fields, noCard: true };
  return fields.card ? fields : { ...fields, card: card.name, cardUntil: card.until };
}

/** What a ticket can be declined for by clicking it, by the names used for its boxes. */
export const DECLINE = { type: 'Ticket type', class: 'Class', from: 'From', to: 'To', date: 'Date', until: 'Valid until', discount: 'Fourthcard on the ticket', card: 'Fourthcard', cardUntil: 'Fourthcard’s date' };

/** A question from the computer to the guard about a ticket it does not answer by itself; cleaned, or null. */
export function cleanAsk(ask) {
  if (!Number.isInteger(ask?.id)) return null;
  const text = (v, max) => (typeof v === 'string' && v ? v.slice(0, max) : null);
  const reasons = Array.isArray(ask.reasons) ? Object.keys(DECLINE).filter((k) => ask.reasons.includes(k)) : [];
  return { id: ask.id, why: text(ask.why, 300) ?? 'This ticket is not clear', type: text(ask.type, 60), from: text(ask.from, 60), to: text(ask.to, 60), accept: ask.accept === true, reasons, likely: reasons.includes(ask.likely) ? ask.likely : null };
}

/** True when the game says that a passenger has no ticket at all. words: those above and on the red button. */
export function noTicket(words) {
  const text = [...words].sort((a, b) => (Math.abs(a.y0 - b.y0) < (a.y1 - a.y0) * 0.6 ? a.x0 - b.x0 : a.y0 - b.y0)).map((w) => w.text.toLowerCase().replace(/[^a-z]/g, '')).filter(Boolean).join(' ');
  return /does not have a? ?ticket/.test(text) && /kick passenger/.test(text);
}

const SAME = ['type', 'from', 'to', 'date', 'until'];
/**
 * Whether the ticket a phone has checked is the one on this screen. An older phone app does not say which it was.
 * The next passenger's may be much like it, so every part that both have read has to be the same.
 */
export function sameTicket(told, fields) {
  return !SAME.some((k) => told?.ticket?.[k] && fields[k] && told.ticket[k] !== fields[k]);
}

/**
 * Whether word from the phone is about an earlier ticket than the one open now. told: { at, age }, when it came
 * and for how long the phone had seen that ticket; closed: when a ticket was last closed on this screen.
 */
export const isOutdated = (told, closed) => Number.isFinite(told?.age) && told.at - told.age < closed - 300;

/**
 * Whether to wait for the phone before answering a ticket by itself. waiting: what the phone last said while its scanner
 * is open, { at, wants: 'card', 'class' or null, ticket }; since: when this ticket was first seen here.
 * Returns 'card' or 'class' if the phone is still asking for it, 'phone' if it may be about to, or null.
 */
export function waitFor(waiting, { fields, result, since, closed, answered }, now = Date.now()) {
  if (!waiting || now - waiting.at > 3500 || answered) return null;
  if (waiting.wants && !isOutdated(waiting, closed) && sameTicket(waiting, fields)) return waiting.wants;
  return result.status === 'valid' && fields.discount && now - since < 8000 ? 'phone' : null;
}

/** The parts of a ticket that tell it from another, as sent by a phone; or null. */
export function cleanTicket(ticket) {
  if (!ticket || typeof ticket !== 'object') return null;
  return Object.fromEntries(SAME.filter((k) => typeof ticket[k] === 'string').map((k) => [k, ticket[k].slice(0, 60)]));
}

/** card as sent by a phone: 'none', { name, until } or null. */
export function cleanCard(card) {
  if (card === 'none') return card;
  if (typeof card?.name !== 'string' || !card.name || !/^\d{4}-\d{2}-\d{2}$/.test(card.until)) return null;
  return { name: card.name.slice(0, 40), until: card.until };
}
