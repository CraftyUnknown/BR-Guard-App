import jsQR from 'jsqr';
import { readFrame } from '../../shared/scan.js';
import { lastDay, ticketCode } from '../../shared/sold.js';
import { TARIFFS, validateTicket } from '../../shared/ticket.js';
import { betterShot, shotsFor, TicketScan } from '../../shared/ticketscan.js';
import { noteTariffs, readTariffs, tariffsNow } from '../../shared/tariffs.js';
import { gameToday, showDate } from '../../shared/time.js';
import { h, openDialog } from './dom.js';
import { detailsOf } from './history.js';
import { drawMarks, LABELS } from './marks.js';
import { canvasFromFile, frameFrom, warmUp } from './ocr.js';

const TITLES = { valid: 'Valid', invalid: 'Invalid', check: 'Check', reading: 'Scanning' };

// What the game's info panel said last; kept between openings of the scanner.
// tariffs: which ticket types it showed as good, or the guard set by hand. Else the clock decides.
const panel = { today: null, readAt: 0, seenAt: 0, tariffs: {}, doubts: {} };

export function openScanner(getRoom, act, record) {
  let running = true;
  let stream = null;
  let region = null;
  let searched = 0;
  let photo = 0; // counts photos and restarts, so that a late reading can tell it is outdated
  let loading = false; // a photo was chosen but is not on show yet
  let reported = '';
  const scan = new TicketScan(judge);
  let lookedForCode = 0;
  let lookedForDetails = 0;
  let shots = { ticket: null, card: null }; // pictures that show most of them, for the history
  let saved = []; // those of them that the history has
  let shownTariffs = '';
  let popup = null; // the question about first class
  let drawn = null; // the boxes on show: { boxes, placed, wrong }
  let since = null; // when the ticket on show was first seen
  let lastSeen = {};
  let sold = null; // the QR ticket on show: { code, seen, placed, box }

  const video = h('video', { playsInline: true, muted: true, autoplay: true });
  const still = h('canvas.still', { hidden: true });
  const overlay = h('canvas.overlay');
  const title = h('strong', {}, TITLES.reading);
  const reasons = h('p', {}, 'Starting the camera');
  const facts = h('dl.facts');
  // Second step, for a ticket that lists a fourthcard.
  const cameraButton = h('button', { onclick: backToCamera }, 'Scan with camera');
  const cardStep = h('div.card-step', { hidden: true },
    h('button.primary', { onclick: () => { const none = scan.noCard(); if (none) finish(none); } }, 'No Fourthcard'), cameraButton);
  const inFirst = (yes) => { popup?.close(); const answer = scan.inFirst(yes); if (answer) finish(answer); };
  const classButtons = () => [h('button.primary', { onclick: () => inFirst(true) }, 'Yes, in first class'), h('button', { onclick: () => inFirst(false) }, 'No, decline')];
  const classStep = h('div.card-step', { hidden: true }, ...classButtons());
  const verdict = h('section.verdict.reading', { 'aria-live': 'polite' }, h('div.verdict-text', {}, title, reasons), facts, cardStep, classStep);
  const tariffs = h('div.tariffs', { role: 'group', 'aria-label': 'Ticket types valid now' });
  const firstButton = h('button.first-area', { title: 'Declines tickets that are not for first class', onclick: () => act({ type: 'firstArea', on: !getRoom().firstArea }) }, 'First class');
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => file.files[0] && readStill(file.files[0]) });
  const nextButton = h('button', { onclick: resume }, 'Next ticket');

  /** The linked computer waits as long as something is still asked here. */
  function tellWaiting() {
    if (!getRoom()?.desktop?.online || document.hidden) return;
    const wants = sold ? null : scan.wantsCard ? 'card' : scan.wantsClass ? 'class' : null;
    act({ type: 'scan', status: 'waiting', wants, ...(wants && seenAs(scan.now().fields)) });
  }
  const seenAs = ({ type, from, to, date, until }) => ({ ticket: { type, from, to, date, until }, age: since ? Date.now() - since : null });
  const waiting = setInterval(tellWaiting, 1000);

  const dialog = openDialog(
    (close) => [
      h('div.view', {}, video, still, overlay),
      h('header.scan-bar', {}, h('button', { onclick: close }, 'Close'), tariffs, firstButton, h('button', { onclick: () => file.click() }, 'Use photo'), nextButton, file),
      verdict,
    ],
    'scanner',
  );
  addEventListener('ticket-checked', showSold);
  addEventListener('room-state', followArea);
  dialog.addEventListener('close', () => {
    removeEventListener('ticket-checked', showSold);
    removeEventListener('room-state', followArea);
    running = false;
    clearInterval(waiting);
    popup?.close();
    resized.disconnect();
    stream?.getTracks().forEach((t) => t.stop());
  });

  const good = () => tariffsNow(panel.tariffs, getRoom().clockOffset);

  function drawTariffs() {
    const now = good();
    shownTariffs = JSON.stringify(now);
    tariffs.replaceChildren(
      ...Object.entries(TARIFFS).map(([key, label]) =>
        h('button.tariff', {
          'aria-pressed': String(now[key]),
          title: 'Follows the clock and the game’s info panel. Tap to change it until the hours next change.',
          onclick: () => {
            noteTariffs(panel.tariffs, { [key]: !good()[key] });
            drawTariffs();
            if (sold) return;
            const { result, fields } = scan.again();
            if (Object.keys(fields).length) show(result, fields);
          },
        }, label),
      ),
    );
  }

  /** In first class or not, from the room, so that the linked computer goes by the same. */
  let inArea = null;
  function followArea() {
    const now = getRoom()?.firstArea === true;
    if (now === inArea) return;
    const before = inArea;
    inArea = now;
    firstButton.setAttribute('aria-pressed', String(now));
    if (before === null) return;
    if (sold) return sold.answer && showSold({ detail: sold.answer });
    const asking = scan.wantsClass;
    const { result, fields } = scan.again();
    if (!Object.keys(fields).length) return;
    if (asking && !scan.wantsClass) popup?.close();
    if (drawn) drawBoxes(drawn.boxes, drawn.placed, result.wrong);
    // A photo and an answered ticket are not looked at again; the camera goes on by itself.
    if (scan.ticket || !still.hidden) report(result, fields);
    show(result, fields);
  }

  function learn(seen) {
    if (seen.today) Object.assign(panel, { today: seen.today, readAt: Date.now() });
    if (seen.tariffs) {
      panel.seenAt = Date.now();
      if (readTariffs(panel.tariffs, seen.tariffs, panel.doubts, getRoom().clockOffset)) panel.seenAt = 0;
      drawTariffs();
    }
  }

  function judge(fields) {
    const { stops, next, skipped, skippedFrom } = getRoom();
    return validateTicket(fields, {
      stops,
      next,
      skipped,
      skippedFrom,
      today: gameToday(panel),
      tariffs: good(),
      firstArea: getRoom().firstArea === true,
    });
  }

  function show(result, fields) {
    const step = !sold && scan.wantsCard && !!result.needsCard;
    cardStep.hidden = !!sold || !scan.wantsCard;
    cameraButton.hidden = still.hidden || !stream;
    const first = !sold && scan.wantsClass;
    classStep.hidden = !first;
    verdict.className = `verdict ${step || first ? 'card' : result.status}`;
    title.textContent = step ? 'Fourthcard' : first ? 'First class' : TITLES[result.status];
    // The first reason only says that no card was seen, which is what this step is about.
    reasons.textContent = step ? [`Now scan the ${result.needsCard} Fourthcard`, ...result.reasons.slice(1)].join('. ') : result.reasons.join('. ');
    const values = {
      type: fields.type,
      from: fields.from,
      to: fields.to,
      date: fields.date && showDate(fields.date),
      until: fields.until && showDate(fields.until),
      discount: fields.discount,
      passengers: fields.passengers,
      number: fields.number,
      card: fields.card && `${fields.card}${fields.cardUntil ? `, until ${showDate(fields.cardUntil)}` : ''}`,
    };
    facts.replaceChildren(...Object.entries(values).filter(([, v]) => v).map(([k, v]) => h('div', {}, h('dt', {}, LABELS[k]), h('dd', {}, v))));
  }

  /** Asks once per ticket; closing the popup leaves the same buttons below the picture. */
  function askClass(asked) {
    if (scan.wantsCard || scan.wantsClass) tellWaiting();
    if (asked || !scan.wantsClass || popup || sold) return;
    const { from, to, type } = scan.asking.fields;
    navigator.vibrate?.(80);
    popup = openDialog(() => [h('h2', {}, 'Is the passenger sitting in first class?'), h('p', {}, `${type}, ${from} to ${to}`), h('div.stack', {}, ...classButtons())], 'sheet');
    popup.addEventListener('close', () => { popup = null; });
  }

  /** How the photo sits on the screen. It moves when the panel below grows or the phone is turned. */
  function placeStill() {
    const { width, height } = overlay.getBoundingClientRect();
    const k = Math.min(width / still.width, height / still.height);
    return { k, x: (width - still.width * k) / 2, y: (height - still.height * k) / 2 };
  }
  const resized = new ResizeObserver(() => {
    if (still.hidden || !drawn) return;
    const placed = placeStill();
    if (sold) sold.placed = placed;
    drawBoxes(drawn.boxes, placed, drawn.wrong);
  });
  resized.observe(overlay);

  /** Red squares around everything recognised. placed: how the frame sits on the screen. */
  function drawBoxes(boxes, placed, wrong = []) {
    drawn = { boxes, placed, wrong };
    const ratio = window.devicePixelRatio || 1;
    const { width, height } = overlay.getBoundingClientRect();
    overlay.width = width * ratio;
    overlay.height = height * ratio;
    const c = overlay.getContext('2d');
    c.scale(ratio, ratio);
    drawMarks(c, boxes, placed, wrong);
  }

  /** answer: what is known of the ticket by now, from all pictures of it. */
  function remember(canvas, { fields, boxes }, answer) {
    const other = ['type', 'from', 'to', 'date'].some((k) => lastSeen[k] && answer[k] && lastSeen[k] !== answer[k]);
    if (!Object.keys(answer).length) since = null;
    else if (!since || other) since = Date.now();
    lastSeen = { ...answer };
    if (!Object.keys(answer).length) shots = { ticket: null, card: null }; // it has gone
    const shot = { canvas, boxes, fields };
    if (fields.type || fields.from || fields.to) shots.ticket = betterShot(shots.ticket, shot, answer);
    if (fields.card) shots.card = betterShot(shots.card, shot, answer);
  }

  /** Tells the linked computer to check, and if set up, answer, the ticket on its screen. */
  function report(result, fields, fresh = false) {
    if (result.status === 'reading') reported = '';
    if (result.status === 'reading') return;
    if (scan.wantsCard || scan.wantsClass) return; // no answer yet
    const ticket = JSON.stringify([result, fields.from, fields.to, fields.type, fields.card]);
    const pictures = shotsFor(shots, fields);
    const checked = { ...result, type: fields.type, from: fields.from, to: fields.to, details: detailsOf(fields) };
    const kept = saved;
    saved = pictures;
    if (ticket === reported) {
      // Nothing new, but a picture that shows more of it.
      if (pictures.some((shot, i) => shot !== kept[i])) record(checked, { shots: pictures, only: true });
      return;
    }
    record(checked, { same: reported !== '', fresh, shots: pictures });
    reported = ticket;
    if (result.status !== 'check' && getRoom().desktop.online) act({ type: 'scan', status: result.status, card: fields.noCard ? 'none' : fields.card && fields.cardUntil ? { name: fields.card, until: fields.cardUntil } : null, first: fields.inFirst, ...seenAs(fields) });
  }

  /** Finds the QR code of a ticket sold in the app: { code, box } in picture coordinates, or null. */
  function findCode(canvas, widest) {
    const k = Math.min(1, widest / Math.max(canvas.width, canvas.height));
    const small = document.createElement('canvas');
    small.width = Math.round(canvas.width * k);
    small.height = Math.round(canvas.height * k);
    const c = small.getContext('2d', { willReadFrequently: true });
    c.drawImage(canvas, 0, 0, small.width, small.height);
    const found = jsQR(c.getImageData(0, 0, small.width, small.height).data, small.width, small.height, { inversionAttempts: 'dontInvert' });
    const code = ticketCode(found?.data);
    if (!code) return null;
    const corners = Object.entries(found.location).filter(([name]) => name.endsWith('Corner')).map(([, p]) => p);
    const [xs, ys] = [corners.map((p) => p.x / k), corners.map((p) => p.y / k)];
    return { code, box: { key: 'qr', x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) } };
  }

  /** Has the server check a code, once for as long as it stays in view. */
  function useCode({ code, box }, placed, canvas) {
    const again = sold?.code === code;
    if (!again) shots = { ticket: { canvas, boxes: [box] }, card: null };
    sold = { code, box, placed, seen: Date.now(), result: again ? sold.result : null, answer: again ? sold.answer : null };
    drawBoxes([box], placed, sold.result?.status === 'invalid' ? ['qr'] : []);
    if (again) return;
    scan.reset();
    reported = '';
    show({ status: 'reading', reasons: ['Checking the ticket'] }, {});
    if (!act({ type: 'checkTicket', code })) sold = null;
  }

  function showSold({ detail }) {
    const { code, result: answer } = detail;
    if (sold?.code !== code) return;
    const again = !!sold.answer;
    sold.answer = detail;
    const wrongClass = getRoom().firstArea && answer.ticket && answer.ticket.class !== 'First' && answer.status !== 'reading';
    const result = wrongClass ? { ...answer, status: 'invalid', reasons: [`${answer.ticket.class} class ticket, not valid in first class`, ...answer.reasons] } : answer;
    sold.result = result;
    const { ticket, status, usedHere, usedElsewhere, back } = result;
    const at = (time) => new Date(time).toTimeString().slice(0, 5);
    const reasons = [...result.reasons];
    if (usedElsewhere) reasons.push(`Already used on another train at ${at(usedElsewhere)}`);
    if (usedHere) reasons.push(`Already checked on this train at ${at(usedHere)}`);
    if (back && status === 'valid') reasons.push('Return journey');
    navigator.vibrate?.(status === 'valid' ? 80 : [120, 80, 120]);
    drawBoxes([sold.box], sold.placed, status === 'invalid' ? ['qr'] : []);
    const fields = ticket ? { type: `${ticket.type}, ${ticket.class}`, from: ticket.from, to: ticket.to, date: ticket.date, until: ticket.type === 'Return' ? lastDay(ticket) : undefined, passengers: ticket.passengers, number: ticket.id } : {};
    show({ status, reasons }, fields);
    // Showing the same ticket again on this train is not another one.
    if (!usedHere) record({ ...result, wrong: status === 'invalid' ? ['qr'] : [], reasons, type: fields.type, from: fields.from, to: fields.to, details: detailsOf(fields) }, { fresh: !again, same: again, shots: [shots.ticket] });
  }

  /** The part of the video that is visible on screen, at camera resolution. */
  function grab() {
    const { width, height } = video.getBoundingClientRect();
    const scale = Math.max(width / video.videoWidth, height / video.videoHeight);
    const w = Math.round(width / scale);
    const hgt = Math.round(height / scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = hgt;
    canvas.getContext('2d', { willReadFrequently: true }).drawImage(video, (video.videoWidth - w) / 2, (video.videoHeight - hgt) / 2, w, hgt, 0, 0, w, hgt);
    return { canvas, placed: { k: scale, x: 0, y: 0 } };
  }

  async function loop() {
    while (running) {
      if (loading || popup || !still.hidden || video.readyState < 2 || document.hidden || !video.videoWidth) {
        await new Promise((r) => setTimeout(r, 200));
        continue;
      }
      const turn = photo;
      const { canvas, placed } = grab();
      // Looking for a QR code is quick, so it is done a few times a second, before reading any text.
      if (Date.now() - lookedForCode > 250) {
        lookedForCode = Date.now();
        const found = findCode(canvas, 900);
        if (found) useCode(found, placed, canvas);
      }
      // The answer stays on screen for a moment after the ticket has gone.
      if (sold && Date.now() - sold.seen < 4000) {
        await new Promise((r) => setTimeout(r, 60));
        continue;
      }
      sold = null;
      try {
        // Searching the whole picture is slow, so with no card in view it is only done now and then.
        const search = Date.now() - searched > 4000;
        // The popup of a smartcard cannot be found by its colour, but is read in one go.
        const details = Date.now() - lookedForDetails > 1000;
        const read = await readFrame(frameFrom(canvas), getRoom().stops, { search, details, today: gameToday(panel), region: search ? null : region, withPanel: Date.now() - panel.seenAt > 15_000 });
        if (search && !read.sure) searched = Date.now();
        if (details) lookedForDetails = Date.now();
        if (!running) return;
        if (turn !== photo) continue;
        region = read.boxes.length ? read.region : null;
        learn(read.panel);
        if (shownTariffs !== JSON.stringify(good())) drawTariffs(); // the hours have changed
        const asked = scan.wantsClass;
        const { fields, result, firm } = scan.add(read.fields, read.sure);
        remember(canvas, read, fields);
        drawBoxes(read.boxes, placed, result.wrong);
        if (firm) report(result, fields);
        show(firm ? result : { status: 'reading', reasons: ['Hold steady'] }, fields);
        askClass(asked);
      } catch (err) {
        console.error(err);
        reasons.textContent = 'The text reader could not start. Close this and try again.';
        await new Promise((r) => setTimeout(r, 2000));
      }
      await new Promise((r) => setTimeout(r, 30));
    }
  }

  async function readStill(source) {
    const turn = ++photo;
    const second = scan.wantsCard; // this photo is of the fourthcard
    if (!second) scan.reset();
    file.value = '';
    loading = true;
    show({ status: 'reading', reasons: ['Reading the photo'] }, second ? scan.ticket : {});
    try {
      const canvas = await canvasFromFile(source);
      if (turn !== photo) return;
      still.width = canvas.width;
      still.height = canvas.height;
      still.getContext('2d').drawImage(canvas, 0, 0);
      still.hidden = false;
      loading = false;
      drawBoxes([], { k: 1, x: 0, y: 0 });
      const code = findCode(canvas, 1600) ?? findCode(canvas, 700);
      if (code) {
        sold = null;
        return useCode(code, placeStill(), canvas);
      }
      sold = null;
      const read = await readFrame(frameFrom(canvas), getRoom().stops, { today: gameToday(panel) });
      if (!running || turn !== photo) return;
      learn(read.panel);
      const asked = scan.wantsClass;
      const { fields, result } = scan.add(read.fields, true);
      remember(canvas, read, fields);
      drawBoxes(read.boxes, placeStill(), result.wrong);
      if (result.status === 'reading') result.reasons = [read.boxes.length ? `${result.reasons[0]}. Try a closer photo` : 'No ticket found in this photo'];
      show(result, fields);
      if (second && scan.wantsCard) reasons.textContent = 'No fourthcard found in this photo. Try another one, or use the camera.';
      reported = '';
      report(result, fields, true);
      askClass(asked);
    } catch (err) {
      console.error(err);
      if (turn !== photo) return;
      loading = false;
      if (scan.wantsCard) show(scan.now().result, scan.ticket);
      else show({ status: 'reading', reasons: ['That photo could not be read. Try another one.'] }, {});
    }
  }

  /** An answer that did not come from a picture. */
  function finish({ fields, result }) {
    photo++;
    loading = false;
    if (drawn) drawBoxes(drawn.boxes, drawn.placed, result.wrong); // marks what it was declined for
    report(result, fields);
    show(result, fields);
  }

  /** The ticket was a photo; its fourthcard may be scanned live. */
  function backToCamera() {
    photo++;
    loading = false;
    still.hidden = true;
    region = null;
    drawBoxes([], { k: 1, x: 0, y: 0 });
    show(scan.now().result, scan.ticket);
  }

  function resume() {
    photo++;
    loading = false;
    sold = null;
    still.hidden = true;
    scan.reset();
    reported = '';
    region = null;
    drawBoxes([], { k: 1, x: 0, y: 0 });
    show({ status: 'reading', reasons: [stream ? 'Point the camera at a ticket' : 'Choose a photo of a ticket'] }, {});
  }

  drawTariffs();
  followArea();
  warmUp();
  (async () => {
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      if (!running) return media.getTracks().forEach((t) => t.stop());
      stream = media;
      video.srcObject = media;
      await video.play();
      if (still.hidden && !loading) reasons.textContent = 'Point the camera at a ticket';
      loop();
    } catch (err) {
      const why = err?.name === 'NotAllowedError' ? 'Camera access is blocked. Allow it in your settings' : 'No camera is available here';
      if (running && photo === 0) reasons.textContent = `${why}, or tap “Use photo”.`;
    }
  })();
}
