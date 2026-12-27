export const LABELS = {
  type: 'Type', from: 'From', to: 'To', date: 'Date', until: 'Valid until', card: 'Fourthcard',
  cardUntil: 'Card expiry', class: 'Class', discount: 'Discount', smartcard: 'Smartcard', qr: 'Ticket', passengers: 'Passengers', number: 'Number',
};

/**
 * Red squares around everything recognised; what is wrong is filled and named.
 * placed: { k, x, y }, how the picture sits on the canvas; unit: the size of one screen pixel there.
 */
export function drawMarks(c, boxes, placed, wrong = [], unit = 1) {
  c.lineWidth = 2.5 * unit;
  c.font = `600 ${12 * unit}px "Overpass Variable", sans-serif`;
  const marks = boxes.map((b) => ({ key: b.key, x: b.x0 * placed.k + placed.x - 4 * unit, y: b.y0 * placed.k + placed.y - 4 * unit, w: (b.x1 - b.x0) * placed.k + 8 * unit, hgt: (b.y1 - b.y0) * placed.k + 8 * unit }));
  c.strokeStyle = '#ff2d2d';
  for (const { x, y, w, hgt } of marks) c.strokeRect(x, y, w, hgt);
  for (const { key, x, y, w, hgt } of marks) {
    // Only the item at fault gets a name tag, so the ticket itself stays readable.
    const label = wrong.includes(key) && LABELS[key];
    if (!label) continue;
    c.fillStyle = 'rgb(255 45 45 / .35)';
    c.fillRect(x, y, w, hgt);
    const tw = c.measureText(label).width + 8 * unit;
    c.fillStyle = '#ff2d2d';
    c.fillRect(x + w - tw, y - 15 * unit, tw, 15 * unit);
    c.fillStyle = '#fff';
    c.fillText(label, x + w - tw + 4 * unit, y - 3 * unit);
  }
}
