import { BRANCHES, LINES, isStation, trainPosition } from '../../shared/network.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...children) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  el.append(...children.filter((c) => c !== null));
  return el;
};

// Baseline of the first line, side the text hangs on, lines (a leading _ makes one small), major station
const LABELS = [
  [148, 273, 'end', ['Avonhill', 'Silverton'], 1], [288, 310, 'middle', ['Tuffnell', 'Town']], [434, 317, 'middle', ['Thornfield', '_Mainline']], [434, 437, 'middle', ['_West']],
  [528, 411, 'middle', ['Worham']], [362, 444, 'middle', ['Islington', 'Square']], [187, 468, 'end', ['Union', 'Street']], [187, 521, 'end', ['Barnsbury', '& Holloway']],
  [187, 574, 'end', ['Durnham', 'Road']], [187, 627, 'end', ['New', 'Street']], [200, 710, 'middle', ['Avonhill', 'Maycross'], 1], [641, 362, 'start', ['Kenwood', 'Palace']],
  [687, 419, 'start', ['Hawley']], [723, 452, 'start', ['Fleetwood']], [759, 487, 'start', ['Rowton']], [793, 523, 'start', ['Belmond Green'], 1], [830, 550, 'start', ['Bawtry', 'Road']],
  [857, 687, 'end', ['Leaton'], 1], [918, 751, 'end', ['Henley Park']], [953, 789, 'end', ['Fortis Green'], 1], [698, 658, 'middle', ['Meryon']], [474, 672, 'end', ['Whetstone']],
  [412, 712, 'end', ['Abbey', 'Road'], 1], [358, 774, 'end', ['Longbow', 'Beach']], [275, 848, 'end', ['Victoria', 'Docks'], 1], [221, 931, 'end', ['Victoria', 'Harbour']],
  [268, 1026, 'end', ['Newhurst']], [268, 1083, 'end', ['Syde-on-Sea'], 1], [452, 886, 'start', ['Longbow']], [468, 958, 'end', ['Russell', 'Lane']], [542, 975, 'start', ['Osidge Hill']],
  [577, 1012, 'start', ['Ashdean Bridge']], [603, 1080, 'middle', ['Ashdean'], 1], [609, 785, 'start', ['Broomfield']], [1028, 637, 'start', ['Palmers Way']], [1070, 591, 'start', ['Freston Junction'], 1],
  [1088, 503, 'end', ['Forestdale']], [1135, 451, 'end', ['Astley']], [1182, 388, 'end', ['Hulme', 'Heath'], 1], [1416, 322, 'middle', ['Stirling', 'Street']], [1516, 259, 'middle', ['Norrington'], 1],
  [1616, 322, 'middle', ['Ive']], [1716, 259, 'middle', ['Wallsend']], [1814, 322, 'middle', ['Ashby-in', '-Kirkside']], [1913, 259, 'middle', ['Cuffley'], 1], [1311, 402, 'start', ['West Norrington']],
  [1311, 468, 'start', ['Bramleigh']], [1311, 534, 'start', ['Cressford']], [1311, 600, 'start', ['Stonebrook Town'], 1], [1101, 747, 'middle', ['Beckford']], [1201, 809, 'middle', ['Langstead']],
  [1300, 749, 'middle', ['Mereford']], [1399, 810, 'middle', ['Fairholt'], 1], [1019, 818, 'end', ['Elmtree House']], [1066, 865, 'end', ['Northcote']], [1144, 874, 'start', ['Mill Bridge'], 1], [1220, 951, 'start', ['Saltcombe']],
  [1094, 982, 'end', ['Rosebury Park']], [1064, 1012, 'end', ['Eldford']], [1038, 1041, 'end', ['Arkley']], [1009, 1075, 'end', ['Fayre'], 1], [1298, 1084, 'middle', ['Brynmouth'], 1],
  [1363, 988, 'middle', ['St Porthen', '_Ferry Road']], [1427, 1065, 'middle', ['Lanlowen']], [1493, 1000, 'middle', ['Lisgarren']], [1560, 1065, 'middle', ['Gwithen']], [1626, 1000, 'middle', ['St Celyn']], [1692, 1065, 'middle', ['Pencarn'], 1],
];
// Stations where only some services of a line call: hollow on the poster
const LIMITED = { intercity: ['Worham', 'Fleetwood', 'Fortis Green', 'Abbey Road', 'Hulme Heath', 'Wallsend', 'Lisgarren', 'Gwithen', 'St Celyn'], regional: ['Stirling Street', 'Ive', 'Longbow Beach', 'Broomfield', 'Ashdean Bridge', 'Arkley'] };
const AREA = { x: 40, y: 225, w: 1920, h: 885 };
const MAX_SCALE = 4;

/** A line with its bends rounded off, as on the poster. */
function trackPath(points) {
  const at = points.map((p) => (isStation(p) ? p.slice(1) : p));
  let d = `M${at[0]}`;
  for (let i = 1; i < at.length - 1; i++) {
    const [a, b, c] = [at[i - 1], at[i], at[i + 1]];
    if (isStation(points[i])) {
      d += `L${b}`;
      continue;
    }
    const cut = (p) => {
      const length = Math.hypot(p[0] - b[0], p[1] - b[1]);
      const k = Math.min(26, length / 2) / length;
      return [b[0] + (p[0] - b[0]) * k, b[1] + (p[1] - b[1]) * k].map((n) => n.toFixed(1));
    };
    d += `L${cut(a)}Q${b} ${cut(c)}`;
  }
  return `${d}L${at.at(-1)}`;
}

/** The network map: drag, wheel, pinch or use the buttons. Trains keep their size at any zoom. */
export function createMap({ onSelect }) {
  const trainLayer = s('g');
  const svg = s('svg', { class: 'network', role: 'img', 'aria-label': 'British Railway network map with your trains' },
    ...BRANCHES.map(([line, points]) => s('path', { d: trackPath(points), stroke: LINES[line].colour, class: 'track' })),
    s('path', { d: 'M290 382V414', class: 'walk' }), s('path', { d: 'M434 382V414', class: 'walk dashed' }),
    ...BRANCHES.flatMap(([line, points]) => points.filter(isStation).map(([name, cx, cy]) => {
      const limited = LIMITED[line]?.includes(name);
      return s('circle', { cx, cy, r: limited ? 4.8 : 6, class: limited ? 'station limited' : 'station' });
    })),
    ...LABELS.map(([x, y, anchor, lines, major]) => s('text', { x, y, 'text-anchor': anchor, class: major ? 'major' : 'minor' },
      ...lines.map((t, i) => {
        const span = s('tspan', { x, dy: i ? (t[0] === '_' ? '.8em' : '1em') : null, class: t[0] === '_' ? 'small' : null });
        span.textContent = t.replace('_', '');
        return span;
      }))),
    trainLayer);

  let view = null; // { x, y: map point at the top left, k: screen pixels per map unit }
  let trains = [];
  let chosen = null;
  const box = () => svg.getBoundingClientRect();
  const smallest = () => Math.min(box().width / AREA.w, box().height / AREA.h);

  function apply() {
    const { width, height } = box();
    if (!width || !height) return;
    view.k = Math.min(MAX_SCALE, Math.max(smallest(), view.k));
    // The map may not be pushed out of sight; along a side where it is smaller, it is centred.
    for (const [axis, side, room] of [['x', 'w', width], ['y', 'h', height]]) {
      const seen = room / view.k;
      view[axis] = seen >= AREA[side] ? AREA[axis] - (seen - AREA[side]) / 2 : Math.min(AREA[axis] + AREA[side] - seen, Math.max(AREA[axis], view[axis]));
    }
    svg.setAttribute('viewBox', `${view.x} ${view.y} ${width / view.k} ${height / view.k}`);
    svg.style.setProperty('--label', `${Math.max(20, 11 / view.k)}px`);
    svg.classList.toggle('far', view.k < 0.5);
    drawTrains();
  }

  function zoom(factor, px = box().width / 2, py = box().height / 2) {
    const k = Math.min(MAX_SCALE, Math.max(smallest(), view.k * factor));
    view = { x: view.x + px / view.k - px / k, y: view.y + py / view.k - py / k, k };
    apply();
  }

  /** Shows all trains, or the whole map when there are none. */
  function fit() {
    const { width, height } = box();
    if (!width || !height) return;
    const at = trains.map((t) => t.at).filter(Boolean);
    let area = AREA;
    if (at.length) {
      const [xs, ys] = [at.map((p) => p.x), at.map((p) => p.y)];
      area = { x: Math.min(...xs) - 170, y: Math.min(...ys) - 130, w: Math.max(...xs) - Math.min(...xs) + 340, h: Math.max(...ys) - Math.min(...ys) + 260 };
    }
    const k = Math.min(1.1, width / area.w, height / area.h);
    view = { k, x: area.x - (width / k - area.w) / 2, y: area.y - (height / k - area.h) / 2 };
    apply();
  }

  function focus(code) {
    const at = trains.find((t) => t.room.code === code)?.at;
    chosen = code;
    if (at && view) {
      const { width, height } = box();
      const k = Math.max(view.k, 0.8);
      view = { k, x: at.x - width / k / 2, y: at.y - height / k / 2 };
      apply();
    } else drawTrains();
  }

  function drawTrains() {
    if (!view) return;
    const taken = [];
    trainLayer.replaceChildren(...trains.filter((t) => t.at).map(({ room, number, at, clash }) => {
      // Trains at the same place stand side by side.
      let dx = 0;
      while (taken.some(([x, y]) => Math.hypot(at.x * view.k + dx - x, at.y * view.k - y) < 28)) dx += 30;
      taken.push([at.x * view.k + dx, at.y * view.k]);
      const delay = room.stops[Math.min(room.next, room.stops.length - 1)].delay;
      const late = delay > 0;
      const g = s('g', { class: `train${late ? ' late' : ''}${room.terminated ? ' ended' : ''}${room.code === chosen ? ' chosen' : ''}${clash ? ' clash' : ''}`, transform: `translate(${at.x} ${at.y}) scale(${1 / view.k}) translate(${dx} 0)`, 'data-code': room.code },
        s('circle', { r: 24, class: 'touch' }),
        at.angle === null ? null : s('path', { d: 'M13 -8L24 0L13 8Z', transform: `rotate(${at.angle})`, class: 'nose' }),
        s('circle', { r: 14 }),
        s('text', { 'text-anchor': 'middle', y: 5 }));
      g.lastChild.textContent = number;
      if (delay) {
        const tag = s('text', { x: 0, y: -21, 'text-anchor': 'middle', class: 'tag' });
        tag.textContent = `${late ? '+' : '−'}${Math.abs(delay)}`;
        g.append(tag);
      }
      return g;
    }));
  }

  const fingers = new Map();
  let moved = 0;
  let pressed = null;
  const point = (e) => [e.clientX - box().left, e.clientY - box().top];
  svg.addEventListener('pointerdown', (e) => {
    if (!fingers.size) {
      moved = 0;
      pressed = e.target.closest('.train')?.dataset.code ?? null;
    }
    svg.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, point(e));
  });
  svg.addEventListener('pointermove', (e) => {
    const before = fingers.get(e.pointerId);
    if (!before || !view) return;
    const now = point(e);
    const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
    fingers.set(e.pointerId, now);
    moved += Math.hypot(now[0] - before[0], now[1] - before[1]);
    if (moved < 6) return;
    if (other) {
      const [mx, my] = [(now[0] + other[0]) / 2, (now[1] + other[1]) / 2];
      const [ox, oy] = [(before[0] + other[0]) / 2, (before[1] + other[1]) / 2];
      view.x -= (mx - ox) / view.k;
      view.y -= (my - oy) / view.k;
      zoom(Math.hypot(now[0] - other[0], now[1] - other[1]) / Math.max(1, Math.hypot(before[0] - other[0], before[1] - other[1])), mx, my);
    } else {
      view.x -= (now[0] - before[0]) / view.k;
      view.y -= (now[1] - before[1]) / view.k;
      apply();
    }
  });
  const release = (e) => {
    if (!fingers.delete(e.pointerId) || fingers.size) return;
    if (e.type === 'pointerup' && moved < 6 && pressed) onSelect(pressed);
  };
  svg.addEventListener('pointerup', release);
  svg.addEventListener('pointercancel', release);
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (view) zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), ...point(e));
  }, { passive: false });
  new ResizeObserver(() => (view ? apply() : fit())).observe(svg);

  return {
    el: svg, fit, focus, zoom: (f) => view && zoom(f),
    /** list: [{ room, number }] */
    update(list, now = Date.now()) {
      const first = !trains.some((t) => t.at);
      trains = list.map(({ room, number, clash }) => ({ room, number, clash, at: trainPosition(room, now) }));
      // Until someone moves the map, the first trains bring it to where they are.
      if (first && trains.some((t) => t.at) && !moved) fit();
      else drawTrains();
      return new Map(trains.map((t) => [t.room.code, t.at]));
    },
  };
}
