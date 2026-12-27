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

/** card as sent by a phone: 'none', { name, until } or null. */
export function cleanCard(card) {
  if (card === 'none') return card;
  if (typeof card?.name !== 'string' || !card.name || !/^\d{4}-\d{2}-\d{2}$/.test(card.until)) return null;
  return { name: card.name.slice(0, 40), until: card.until };
}
