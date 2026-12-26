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
      const target = boxes.find((b) => b.key === key);
      if (target) return { action: 'reject', box: target, text: `Rejected: ${verdict.reasons[i]}` };
    }
    return null;
  }
  const smartcard = boxes.find((b) => b.key === 'smartcard');
  if (fields.smartcardSeen && !fields.kind && smartcard) return config.smartcard ? { action: 'smartcard', box: smartcard, text: 'Scanned smartcard' } : null;
  return null;
}
