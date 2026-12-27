import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFrame } from '../shared/scan.js';
import { mergePasses } from '../shared/ocr-image.js';
import { chooseClick, cleanCard, withPhone } from '../shared/auto.js';
import { noteTariffs, readTariffs, tariffsAt, tariffsNow } from '../shared/tariffs.js';
import { findDate, parseTicket, stationNamed, TicketTracker, validateTicket } from '../shared/ticket.js';
import { betterShot, shotsFor, TicketScan } from '../shared/ticketscan.js';

const stops = ['A Town', 'B Town', 'C Town', 'D Town'].map((name) => ({ name }));
const judge = (fields) => validateTicket(fields, { stops, next: 2, today: '2026-12-26' });
const plain = { kind: 'paper', type: 'Off-Peak Single', tariff: 'offpeak', trip: 'single', from: 'A Town', to: 'D Town', date: '2026-12-26', discount: null };
const ticket = { ...plain, discount: 'Network' };
const card = { card: 'Network', cardUntil: '2027-01-01' };
const start = (...first) => {
  const scan = new TicketScan(judge);
  first.forEach((f) => scan.add(f, true));
  return scan;
};

test('a ticket without a fourthcard is answered at once', () => {
  const scan = start();
  assert.equal(scan.add(plain, true).result.status, 'valid');
  assert.equal(scan.wantsCard, false);
  assert.equal(scan.noCard(), null);
});

test('first the ticket, then its fourthcard, with nothing in view in between', () => {
  const scan = start(ticket);
  assert.equal(scan.wantsCard, true);
  for (let i = 0; i < 5; i++) assert.equal(scan.add({}).result.needsCard, 'Network');
  assert.equal(scan.add({ card: 'Network' }).result.status, 'reading', 'its expiry is still missing');
  assert.equal(scan.add(card).firm, false, 'one unsure picture is not enough');
  const { result, firm, fields } = scan.add(card);
  assert.deepEqual([result.status, firm, fields.to, fields.card], ['valid', true, 'D Town', 'Network']);
});

test('wrong and expired fourthcards', () => {
  assert.deepEqual(start(ticket).add({ ...card, card: 'Young Adult' }, true).result.wrong, ['card']);
  assert.deepEqual(start(ticket).add({ ...card, cardUntil: '2026-12-01' }, true).result.wrong, ['cardUntil']);
});

test('ticket and fourthcard in one picture', () => assert.equal(start().add({ ...ticket, ...card }, true).result.status, 'valid'));

test('“No Fourthcard” declines the ticket, for that reason first', () => {
  const scan = start(ticket);
  const { result, fields } = scan.noCard();
  assert.deepEqual([result.status, result.wrong[0]], ['invalid', 'discount']);
  assert.match(result.reasons[0], /^No Fourthcard/);
  assert.equal(scan.wantsCard, false);
  assert.equal(scan.add(ticket, true).result.status, 'invalid', 'stays declined while in view');
  assert.deepEqual(judge({ ...fields, to: 'Fleetwood' }).wrong, ['discount', 'to']);
});

test('a wrong ticket is declined without asking for the card', () => {
  const scan = start();
  assert.deepEqual(scan.add({ ...ticket, date: '2026-12-25' }, true).result.wrong, ['date']);
  assert.equal(scan.wantsCard, false);
});

test('the next passenger starts anew', () => {
  const other = { ...ticket, from: 'B Town' };
  const waiting = start(ticket);
  waiting.add(other);
  assert.equal(waiting.ticket.from, 'A Town', 'maybe a misread');
  waiting.add(other, true);
  assert.equal(waiting.ticket.from, 'B Town');
  const done = start(ticket, card);
  assert.equal(done.settled.result.status, 'valid');
  assert.equal(done.add({ ...ticket, ...card, cardUntil: '2026-12-01' }, true).result.status, 'invalid', 'same ticket, another card');
  const gone = start(ticket, card);
  gone.add({});
  gone.add({});
  assert.equal(gone.ticket, null);
});

test('a fourthcard alone is no ticket', () => assert.deepEqual(judge({ ...card, cardUntil: '2026-12-01' }), { status: 'reading', reasons: ['Scan the ticket first, then the fourthcard'] }));

test('the computer clicks the fourthcard line of the ticket', () => {
  const read = { fields: ticket, boxes: [{ key: 'to', x0: 1 }, { key: 'discount', x0: 2 }], accept: { x0: 9 } };
  const on = { accept: true, reject: true };
  const click = (told) => chooseClick(read, judge(withPhone(ticket, { card: told })), on);
  assert.deepEqual([click('none').action, click('none').box.x0], ['reject', 2]);
  assert.equal(click({ name: 'Network', until: '2026-12-01' }).box.x0, 2);
  assert.equal(click({ name: 'Network', until: '2027-01-01' }).action, 'accept');
  assert.equal(click(null), null, 'nothing known about the card: left to the guard');
  assert.equal(chooseClick(read, judge(withPhone(ticket, { card: 'none' })), { accept: true, reject: false }), null, 'not switched on');
  assert.equal(judge(withPhone(plain, { card: 'none' })).status, 'valid', 'the screen shows a ticket without fourthcard');
});

test('what a phone may say about the card', () => {
  assert.equal(cleanCard('none'), 'none');
  assert.deepEqual(cleanCard({ name: 'Network', until: '2027-01-01', more: 1 }), { name: 'Network', until: '2027-01-01' });
  for (const bad of [null, undefined, 'x', {}, { name: 'Network' }, { name: 5, until: '2027-01-01' }, { name: 'Network', until: 'soon' }]) assert.equal(cleanCard(bad), null);
});

test('reads Advance tickets and first class', () => {
  const type = (text) => parseTicket(text.split(' ').map((t, i) => ({ text: t, x0: i * 60, x1: i * 60 + 55, y0: 0, y1: 12, conf: 95 })));
  const { fields, boxes } = type('Advance Single 1st');
  assert.deepEqual([fields.type, fields.tariff, fields.trip, fields.class], ['Advance Single 1st', 'advance', 'single', 'First']);
  assert.equal(boxes.find((b) => b.key === 'class').x0, 120, 'only the “1st” is marked');
  for (const [text, label, cls] of [['Advance Single', 'Advance Single'], ['Super Off-Peak Return Ist', 'Super Off-Peak Return 1st', 'First'], ['Anytime Day Return 1st', 'Anytime Day Return 1st', 'First'], ['Off-Peak Single', 'Off-Peak Single']]) {
    const got = type(text).fields;
    assert.deepEqual([got.type, got.class], [label, cls]);
  }
});

test('first class is asked last, and declined for if the passenger does not sit there', () => {
  const first = { ...ticket, type: 'Advance Single 1st', tariff: 'advance', class: 'First' };
  const scan = start(first);
  assert.deepEqual([scan.wantsCard, scan.wantsClass], [true, false]);
  assert.equal(scan.add(card).firm, false);
  assert.equal(scan.wantsClass, false, 'one unsure look at the card is not enough');
  scan.add(card);
  assert.deepEqual([scan.wantsCard, scan.wantsClass], [false, true]);
  scan.add({});
  scan.add({});
  assert.equal(scan.wantsClass, true, 'waits for the guard');
  assert.deepEqual(scan.inFirst(false).result.wrong, ['class']);
  assert.equal(scan.wantsClass, false);

  const plainFirst = start({ ...plain, class: 'First' });
  assert.equal(plainFirst.wantsClass, true);
  assert.equal(plainFirst.inFirst(true).result.status, 'valid');
  assert.equal(start({ ...plain, class: 'Standard' }).wantsClass, false);
  assert.equal(start({ ...plain, class: 'First', date: '2026-12-25' }).wantsClass, false, 'wrong anyway');
  const none = start(first);
  none.noCard();
  assert.equal(none.wantsClass, false);
});

test('the computer is told about first class', () => {
  const f = { ...plain, class: 'First' };
  const read = { fields: f, boxes: [{ key: 'class', x0: 3 }], accept: { x0: 9 } };
  const click = (first) => chooseClick(read, judge(withPhone(f, { first })), { accept: true, reject: true });
  assert.equal(click(null), null);
  assert.equal(click(true).action, 'accept');
  assert.equal(click(false).box.x0, 3);
});

test('the day in the game: yesterday’s or a misread date from its panel does not count', async () => {
  const { gameToday } = await import('../shared/time.js');
  const at = (iso) => Date.parse(iso);
  assert.equal(gameToday({}, at('2026-12-27T14:00:00Z')), '2026-12-27');
  assert.equal(gameToday({ today: '2026-12-26', readAt: at('2026-12-26T21:00:00Z') }, at('2026-12-27T14:00:00Z')), '2026-12-27', 'left open overnight');
  assert.equal(gameToday({ today: '2026-12-21', readAt: at('2026-12-27T13:59:00Z') }, at('2026-12-27T14:00:00Z')), '2026-12-27', 'misread');
  assert.equal(gameToday({ today: '2026-12-26', readAt: at('2026-12-26T23:55:00Z') }, at('2026-12-27T00:03:00Z')), '2026-12-27', 'read just before midnight');
  assert.equal(gameToday({ today: '2026-12-26', readAt: at('2026-12-27T00:02:00Z') }, at('2026-12-27T00:03:00Z')), '2026-12-26', 'the game changes a little later');
});

test('a date that speaks against a ticket is read again before it counts', async () => {
  const { readFrame } = await import('../shared/scan.js');
  const w = (text, x0, y0, x1 = x0 + text.length * 9) => ({ text, conf: 95, x0, y0, x1, y1: y0 + 14 });
  const read = async (first, ...again) => {
    const words = [w('Ticket', 10, 0), w('Details', 70, 0), w('Travel', 0, 60), w('Date', 60, 60), w(first, 150, 60), w('Ticket', 0, 90), w('Type', 60, 90), w('Anytime', 150, 90), w('Single', 220, 90), w('From', 0, 20), w('Leaton', 150, 20), w('To', 0, 40), w('Rowton', 150, 40), w('Class', 0, 120), w('Standard', 150, 120), w('Fourthcard', 0, 150), w('-', 150, 150, 156)];
    const frame = { width: 600, height: 400, accept: null, cards: () => [], colourOf: () => null, ocr: async (rect) => (rect.x1 - rect.x0 < 200 ? [w(again.shift(), 150, 60)] : words) };
    return (await readFrame(frame, [{ name: 'Leaton' }, { name: 'Rowton' }], { today: '2026-12-27' })).fields.date;
  };
  assert.equal(await read('27/12/2026'), '2026-12-27', 'nothing to confirm');
  assert.equal(await read('21/12/2026', '27/12/2026', '27/12/2026', '21/12/2026'), undefined, 'two against two: left open');
  assert.equal(await read('21/12/2026', '27/12/2026', '27/12/2026', 'x'), '2026-12-27');
  assert.equal(await read('21/12/2026', '21/12/2026', '21/12/2026', '27/12/2026'), '2026-12-21', 'really an old ticket');
});

test('an older return is good for as long as is printed on it', () => {
  const ticket = { kind: 'eticket', type: 'Anytime Return', tariff: 'anytime', trip: 'return', from: 'Leaton', to: 'Rowton', date: '2026-12-05', discount: null };
  const about = { stops: [{ name: 'Leaton' }, { name: 'Rowton' }], next: 1, today: '2026-12-27' };
  assert.equal(validateTicket({ ...ticket, until: '2027-01-04' }, about).status, 'valid');
  assert.equal(validateTicket({ ...ticket, until: '2026-12-26' }, about).status, 'invalid');
  assert.equal(validateTicket({ ...ticket, kind: 'smartcard' }, about).status, 'check');
});

test('"Valid until 29-DEC-2026" is the last day, not the day of travel', () => {
  const w = (text, x0, y0, h = 14) => text.split(' ').map((t, i, all) => ({ text: t, conf: 95, x0: x0 + all.slice(0, i).join(' ').length * 9 + (i ? 9 : 0), y0, x1: x0 + all.slice(0, i + 1).join(' ').length * 9, y1: y0 + h }));
  const paper = (type, label, date) => parseTicket([...w(type, 0, 0, 18), ...w('Valid for one journey', 0, 40), ...w('From', 0, 65), ...w('Leaton', 70, 65), ...w('To', 0, 90), ...w('Rowton', 70, 90), ...w(label, 330, 36, 9), ...w(date, 320, 50), ...w('Standard Class', 40, 130), ...w('Refundable and exchangeable for a fee', 0, 180)], [{ name: 'Leaton' }, { name: 'Rowton' }]).fields;
  const judge = (fields) => validateTicket(fields, { stops: [{ name: 'Leaton' }, { name: 'Rowton' }], next: 1, today: '2026-12-27' });
  for (const [label, date] of [['Valid until', '29-DEC-2026'], ['VALID UNTIL', '25-JAN-2027'], ['Valid until', '27-DEC-2026']]) assert.deepEqual(judge(paper('Anytime Return', label, date)), { status: 'valid', reasons: [] }, `${label} ${date}`);
  assert.equal(judge(paper('Anytime Single', 'Valid until', '29-DEC-2026')).status, 'valid');
  assert.match(judge(paper('Anytime Return', 'Valid until', '26-DEC-2026')).reasons[0], /Expired/);
  assert.match(judge(paper('Anytime Return', 'Valid until', '29-JAN-2027')).reasons[0], /limit/);
  assert.match(judge(paper('Anytime Single', 'Date of Travel', '29-DEC-2026')).reasons[0], /Not valid until/);
  for (const type of ['Anytime Single', 'Anytime Return']) assert.equal(judge(paper(type, 'x', '29-DEC-2026')).status, 'check', 'the label was not legible');
  assert.equal(judge({ ...paper('Anytime Return', 'x', '29-DEC-2026'), discount: 'Network' }).needsCard, undefined);
  // One picture with the label and one without are still the same ticket.
  const tracker = new TicketTracker();
  tracker.add(paper('Anytime Return', 'Valid until', '29-DEC-2026'));
  assert.equal(judge(tracker.add(paper('Anytime Return', 'x', '29-DEC-2026'))).status, 'valid');
});

test('capitals on an e-ticket and a long year on a fourthcard do not turn into a travel date', () => {
  const w = (text, x0, y0, h = 10) => ({ text, conf: 95, x0, y0, x1: x0 + text.length * 8, y1: y0 + h });
  const { fields } = parseTicket([w('27', 60, 0), w('DEC', 80, 0), w('2026', 108, 0), w('CUF', 250, 0), w('-', 278, 0), w('AVH', 290, 0), w('VALID', 250, 100), w('UNTIL', 294, 100), w('25', 250, 114), w('JAN', 270, 114), w('2027', 298, 114),
    w('YOUTH', 500, 0), w('SAVER', 544, 0), w('FOURTHCARD', 588, 0), w('VALID', 500, 100), w('UNTIL', 544, 100), w('19', 500, 114), w('APR', 520, 114), w('2027', 548, 114)]);
  assert.deepEqual([fields.date, fields.until, fields.card, fields.cardUntil], ['2026-12-27', '2027-01-25', 'Youth Saver', '2027-04-19']);
});

test('off-peak and super off-peak go by the clock on weekdays, and are good all weekend', () => {
  const good = (time, day = '2026-12-28') => Object.entries(tariffsAt(Date.parse(`${day}T${time}:00Z`))).filter(([, ok]) => ok).map(([k]) => k).join();
  const [all, off, any] = ['anytime,offpeak,superoffpeak', 'anytime,offpeak', 'anytime'];
  for (const [time, want] of [['00:00', all], ['04:29', all], ['04:30', off], ['05:59', off], ['06:00', any], ['09:29', any], ['09:30', off], ['10:00', all], ['15:29', all], ['15:30', off], ['19:29', off], ['19:30', all], ['23:59', all]]) assert.equal(good(time), want, time);
  for (const day of ['2026-12-26', '2026-12-27']) assert.equal(good('08:00', day), all, day);
  assert.equal(tariffsAt(Date.parse('2026-07-01T08:45:00Z')).offpeak, true, 'summer time');
  assert.equal(tariffsAt(Date.parse('2026-12-28T09:00:00Z'), 45).offpeak, true, 'the game’s clock is ahead');
});

test('the game’s info panel counts before the clock, until the hours next change', () => {
  const at = (time) => Date.parse(`2026-12-28T${time}:00Z`);
  const seen = {};
  noteTariffs(seen, { offpeak: true, superoffpeak: false }, at('08:00'));
  assert.equal(tariffsNow(seen, 0, at('09:00')).offpeak, true);
  assert.equal(tariffsNow(seen, 0, at('10:30')).superoffpeak, true);
  assert.equal(tariffsNow({}, 0, at('09:00')).offpeak, false);
});

test('an Advance ticket is good at any time, but only on its date', () => {
  const about = { stops: [{ name: 'Leaton' }, { name: 'Rowton' }], next: 1, today: '2026-12-28', tariffs: tariffsAt(Date.parse('2026-12-28T08:00:00Z')) };
  const advance = { kind: 'paper', type: 'Advance Single', tariff: 'advance', trip: 'single', from: 'Leaton', to: 'Rowton', discount: null };
  assert.equal(validateTicket({ ...advance, date: '2026-12-28' }, about).status, 'valid');
  assert.match(validateTicket({ ...advance, date: '2026-12-29' }, about).reasons[0], /Not valid until/);
  assert.match(validateTicket({ ...advance, until: '2026-12-29' }, about).reasons[0], /Not valid until/);
  assert.match(validateTicket({ ...advance, date: '2026-12-27' }, about).reasons[0], /not today/);
  assert.match(validateTicket({ ...advance, type: 'Off-Peak Single', tariff: 'offpeak', date: '2026-12-28' }, about).reasons[0], /not valid at this time \(before 06:00 and from 09:30 on weekdays\)/);
});

test('the outward half of a paper return: "05-Feb-2026" is its day of travel', () => {
  const w = (text, x0, y0, h = 14) => ({ text, conf: 95, x0, y0, x1: x0 + text.length * 9, y1: y0 + h });
  const read = (label) => parseTicket([w('Off-Peak', 0, 0), w('Return', 80, 0), w('Outward', 330, 0), w('Valid', 0, 40), w('for', 50, 40), w('one', 82, 40), w('journey', 114, 40), ...label, w('05-Feb-2026', 330, 50), w('FromMeryon', 0, 65), w('To', 0, 90), w('Leaton', 70, 90), w('Standard', 40, 130), w('Class', 118, 130), w('Network', 40, 150)], [{ name: 'Meryon' }, { name: 'Leaton' }]).fields;
  for (const label of [[], [w('Date', 330, 36, 9), w('of', 370, 36, 9), w('Travel', 392, 36, 9)]]) {
    const fields = read(label);
    assert.deepEqual([fields.type, fields.from, fields.to, fields.date, fields.until, fields.discount], ['Off-Peak Return', 'Meryon', 'Leaton', '2026-02-05', undefined, 'Network']);
    const judge = (today) => validateTicket({ ...fields, noCard: false, discount: null }, { stops: [{ name: 'Meryon' }, { name: 'Leaton' }], next: 1, today });
    assert.equal(judge('2026-02-05').status, 'valid');
    assert.match(judge('2026-02-06').reasons[0], /Outward part/);
    assert.match(judge('2026-02-04').reasons[0], /Not valid until/);
  }
});

test('an e-ticket shortens long names', () => {
  const w = (text, x0, y0, h = 10) => ({ text, conf: 95, x0, y0, x1: x0 + text.length * h * 0.8, y1: y0 + h });
  const { fields } = parseTicket([w('BELMOND', 0, 0), w('GREEN', 62, 0), w('AVONHILL', 300, 0), w('BGN', 0, 14, 24), w('AVH', 306, 14, 24), w('TICKET', 0, 60), w('TYPE', 54, 60)], [{ name: 'Belmond Green' }, { name: 'Avonhill Silverton' }]);
  assert.deepEqual([fields.from, fields.to], ['Belmond Green', 'Avonhill Silverton']);
});

test('a return e-ticket "Valid on" one day needs no other date', () => {
  const w = (text, x0, y0, x1, y1) => ({ text, conf: 90, x0, y0, x1, y1 });
  const at = (day) => parseTicket([
    w('27', 147, 95, 172, 111), w('DEC', 178, 95, 226, 111), w('2026', 233, 95, 295, 111), w('FTJ', 396, 95, 432, 112), w('-', 437, 103, 443, 105), w('AVH', 449, 95, 507, 112),
    w('FRESTON', 93, 151, 163, 163), w('JUNCTION', 168, 151, 256, 163), w('AVONHILL', 329, 151, 410, 163), w('SILVERTON', 414, 151, 507, 163), w('FTJ', 94, 175, 178, 211), w('AVH', 398, 175, 506, 211),
    w('TICKET', 93, 238, 144, 250), w('TYPE', 149, 238, 194, 250), w('ROUTE', 451, 238, 507, 250), w('Off-Peak', 93, 255, 170, 272), w('Return', 175, 255, 241, 270), w('Any', 374, 255, 405, 274), w('Permitted', 410, 255, 507, 270),
    w('FOURTHCARD', 93, 298, 208, 310), w('—', 93, 322, 111, 324), w('VALID', 428, 298, 475, 310), w(day, 480, 298, 507, 310), w('27', 396, 316, 416, 330), w('Dec', 421, 316, 456, 330), w('2026', 462, 316, 507, 330)], about.stops).fields;
  const about = { stops: [{ name: 'Freston Junction' }, { name: 'Avonhill Silverton' }], next: 1, today: '2026-12-27' };
  const fields = at('ON');
  assert.deepEqual([fields.date, fields.until, fields.type], ['2026-12-27', undefined, 'Off-Peak Return']);
  assert.equal(validateTicket(fields, about).status, 'valid');
  assert.deepEqual(validateTicket(fields, { ...about, today: '2026-12-28' }).wrong, ['date']);
  assert.deepEqual(validateTicket(fields, { ...about, today: '2026-12-26' }).wrong, ['date']);
  assert.equal(validateTicket({ ...fields, oneDay: undefined }, about).status, 'reading', 'its other date was not read yet');
});

test('dates with a letter misread', () => {
  const read = (text) => findDate(text)?.iso;
  for (const text of ['27 Dec 2026', '27 OEC 2026', '27 DFC 2026', '27 DEC 2O26', '27 DEC 20 26', '27DEC2026']) assert.equal(read(text), '2026-12-27', text);
  assert.equal(read('27 JUM 2026'), undefined, 'June or July');
  assert.equal(read('27-DEC-26'), '2026-12-27');
});

test('tilted pictures: words whose boxes overlap, and values beside their labels', () => {
  // As read from a picture held at an angle: "MAR(96 331,695,416,714)" is conf and box
  const words = (list) => [...list.matchAll(/(\S+?)\((\d+) (\d+),(\d+),(\d+),(\d+)\)/g)].map(([, text, conf, x0, y0, x1, y1]) => ({ text, conf: +conf, x0: +x0, y0: +y0, x1: +x1, y1: +y1 }));
  const card = words('NETWORK(93 386,429,520,452) FOURTHCARD(91 528,434,707,458) VALID(95 304,675,362,690) UNTIL(94 369,677,423,692) ISSUED(95 538,683,605,698) 13(78 304,692,329,721) MAR(95 331,695,416,714) 27(96 391,692,419,721) In(84 537,703,558,719) Station(96 566,703,645,723)');
  for (const read of [card, mergePasses([card]), mergePasses([card, card.map((w) => ({ ...w, conf: w.conf - 3 }))])]) {
    const { card: name, cardUntil } = parseTicket(read).fields;
    assert.deepEqual([name, cardUntil], ['Network', '2027-03-13']);
  }
  const line = ['Worham', 'Marblethorpe', 'Bawtry Road'].map((name) => ({ name }));
  const popup = 'Ticket(84 633,728,697,746) Details(88 705,732,780,752) From(95 480,745,530,762) Worham(91 614,755,697,774) To(96 478,773,500,788) Bawtry(92 612,783,682,804) Road(94 689,788,737,804) Travel(96 476,801,533,818) Date(96 540,806,585,822) 2712/2026(58 609,810,711,831) Ticket(96 474,826,532,850) Type(96 539,828,585,855) Super(96 608,839,665,858) Off-Peak(81 670,843,755,862) Return(96 762,849,828,867) Class(94 472,857,522,874) First(96 606,866,649,882) -(74 604,900,611,904) Fourthcard(88 470,884,579,906)';
  const wanted = ['Super Off-Peak Return', 'superoffpeak', 'Worham', 'Bawtry Road', '2026-12-27', 'First', null];
  const get = (list) => { const { fields: f } = parseTicket(words(list), line); return [f.type, f.tariff, f.from, f.to, f.date, f.class, f.discount]; };
  assert.deepEqual(get(popup), wanted);
  assert.deepEqual(get(popup.replace('Super(96 608,839,665,858) ', '')), wanted, 'its first word was not legible');
  // The picture itself falls by about 5 degrees. Tilted the other way or a little further, every value still belongs to its own label.
  for (const turn of [-0.16, -0.08, 0.03]) {
    const turned = words(popup).map((w) => { const [dx, dy] = [-turn * (w.y0 - 745), turn * (w.x0 - 480)]; return { ...w, x0: w.x0 + dx, x1: w.x1 + dx, y0: w.y0 + dy, y1: w.y1 + dy }; });
    const { fields: f } = parseTicket(turned, line);
    assert.deepEqual([f.from, f.to, f.date, f.class], ['Worham', 'Bawtry Road', '2026-12-27', 'First'], `turned by ${turn}`);
  }
});

test('an "Off-Peak" that stands where it should is not made "Super Off-Peak"', () => {
  const w = (text, x0, y0, x1) => ({ text, conf: 95, x0, y0, x1, y1: y0 + 14 });
  const { fields } = parseTicket([w('From', 0, 0, 40), w('Worham', 100, 0, 160), w('To', 0, 25, 20), w('Leaton', 100, 25, 150), w('Travel Date', 0, 50, 80), w('27/12/2026', 100, 50, 170), w('Ticket Type', 0, 75, 80), w('Off-Peak', 100, 75, 165), w('Return', 170, 75, 220), w('Class', 0, 100, 40), w('Standard', 100, 100, 165)]);
  assert.deepEqual([fields.type, fields.tariff], ['Off-Peak Return', 'offpeak']);
});

test('in the first class area only first class tickets are good, and nothing is asked', () => {
  let firstArea = true;
  const inArea = (fields) => validateTicket(fields, { stops, next: 2, today: '2026-12-26', firstArea });
  const first = { ...plain, class: 'First' };
  const standard = { ...plain, class: 'Standard' };
  assert.equal(inArea(first).status, 'valid');
  assert.deepEqual([inArea(standard).status, inArea(standard).wrong], ['invalid', ['class']]);
  assert.deepEqual(inArea({ ...standard, discount: 'Network' }).wrong, ['class'], 'no need for the fourthcard any more');
  assert.equal(inArea(plain).status, 'reading', 'its class was not legible yet');
  assert.deepEqual(inArea({ ...plain, kind: 'eticket' }).wrong, ['type'], 'an e-ticket only says so if it is first class');
  assert.equal(inArea({ ...first, date: '2026-12-25' }).status, 'invalid');
  const read = (fields) => ({ fields, boxes: [{ key: 'class', x0: 3 }], accept: { x0: 9 } });
  const click = (fields) => chooseClick(read(fields), inArea(fields), { accept: true, reject: true });
  assert.deepEqual([click(first).action, click(standard).action, click(standard).box.x0], ['accept', 'reject', 3]);

  // Switched on or off while a ticket is on show
  const scan = new TicketScan(inArea);
  firstArea = false;
  scan.add({ ...standard, discount: 'Network' }, true);
  assert.equal(scan.wantsCard, true);
  firstArea = true;
  assert.equal(scan.again().result.status, 'invalid');
  assert.equal(scan.wantsCard, false);
  firstArea = false;
  scan.reset();
  scan.add(first, true);
  assert.equal(scan.wantsClass, true);
  firstArea = true;
  assert.equal(scan.again().result.status, 'valid');
  firstArea = false;
  assert.equal(scan.again().result.status, 'valid', 'stays answered');
});

test('the history keeps the picture that shows most of the ticket', () => {
  const shot = (fields, ...keys) => ({ fields, boxes: keys.map((key) => ({ key })) });
  const known = { from: 'Leaton', to: 'Rowton', type: 'Off-Peak Return', date: '2026-12-26' };
  const all = shot(known, 'from', 'to', 'type', 'date');
  const part = shot({ from: 'Leaton', to: 'Rowton' }, 'from', 'to');
  assert.equal(betterShot(null, part, known), part);
  assert.equal(betterShot(part, all, known), all);
  assert.equal(betterShot(all, part, known), all);
  assert.equal(betterShot(part, shot({ ...known, to: 'Hawley' }, 'from', 'to', 'type', 'date'), known), part, 'misread');
  assert.equal(betterShot(all, part, { from: 'Leaton', to: 'Hawley' }), part, 'another ticket');
  const card = shot({ card: 'Network', cardUntil: '2027-01-01' }, 'card', 'cardUntil');
  assert.deepEqual(shotsFor({ ticket: all, card }, { ...known, card: 'Network' }), [all, card]);
  assert.deepEqual(shotsFor({ ticket: all, card }, known), [all], 'left over from the last passenger');
  const both = shot({ ...known, ...card.fields }, 'from', 'card', 'cardUntil');
  assert.deepEqual(shotsFor({ ticket: both, card }, both.fields), [both]);
  assert.deepEqual(shotsFor({ ticket: null, card: null }, {}), []);
});

test('a station whose name was read badly does not make the ticket invalid', () => {
  const names = ['Belmond Green', 'Leaton', 'Avonhill Silverton'];
  assert.equal(stationNamed('Silverton', names), 'Avonhill Silverton');
  assert.equal(stationNamed('Iverton', names, 'AVH'), 'Avonhill Silverton');
  assert.equal(stationNamed('Avonhill', names), null, 'there are two');
  assert.equal(stationNamed('Longbow', ['Longbow Beach']), 'Longbow', 'a station of its own');
  assert.equal(stationNamed('Norrington', ['Norton Green', 'Norringtan']), 'Norrington');
  assert.equal(stationNamed('Xyzzy', names), null);
  const judged = (to) => validateTicket({ ...plain, from: 'Belmond Green', to }, { stops: names.map((name) => ({ name })), next: 1, today: '2026-12-26' });
  assert.equal(judged('Qwertz').status, 'check', 'no such station');
  assert.equal(judged('Fleetwood').status, 'invalid');
});

test('a station the clock has passed by itself is not held against a ticket', () => {
  const names = ['A Town', 'B Town', 'C Town', 'D Town', 'E Town'].map((name) => ({ name }));
  const to = (name, more) => validateTicket({ ...plain, from: 'A Town', to: name }, { stops: names, next: 4, today: '2026-12-26', ...more }).status;
  assert.deepEqual([to('C Town', {}), to('C Town', { skipped: true, skippedFrom: 2 }), to('B Town', { skipped: true, skippedFrom: 2 })], ['invalid', 'check', 'invalid']);
});

test('the info panel has to say twice what the clock does not', () => {
  const [seen, doubts, now] = [{}, {}, Date.parse('2026-12-26T12:00:00Z')];
  assert.equal(readTariffs(seen, { offpeak: false, anytime: true }, doubts, 0, now), true);
  assert.equal(tariffsNow(seen, 0, now).offpeak, true);
  assert.equal(readTariffs(seen, { offpeak: true }, doubts, 0, now), false, 'misread');
  readTariffs(seen, { offpeak: false }, doubts, 0, now);
  assert.equal(tariffsNow(seen, 0, now).offpeak, true);
  assert.equal(readTariffs(seen, { offpeak: false }, doubts, 0, now), false);
  assert.equal(tariffsNow(seen, 0, now).offpeak, false);
});

test('a fourthcard line that was not legible does not count as none', async () => {
  const w = (text, x0, y0, x1) => ({ text, x0, y0, x1, y1: y0 + 10, conf: 95 });
  const words = [w('BGN - AVH', 200, 10, 260), w('TICKET TYPE', 10, 40, 70), w('Advance Single', 10, 52, 90), w('FOURTHCARD', 10, 80, 70)];
  const read = (width, close) => readFrame({ width: 300, height: 200, passes: ['grey'], accept: null, colourOf: () => null, cards: () => [{ x0: 0, y0: 0, x1: 300, y1: 200, bright: true }], inkWidth: () => width, ocr: async (r) => (r.y0 > 80 ? close : words) }, [], { withPanel: false }).then((r) => r.fields.discount);
  assert.equal(await read(8, []), null, 'a dash');
  assert.equal(await read(60, [w('Netwark', 10, 92, 60)]), 'Network');
  assert.equal(await read(60, []), undefined);
});
