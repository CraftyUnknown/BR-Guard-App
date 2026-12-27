import { isBehind } from './calls.js';
import { bestMatch, letters } from './text.js';
import { ukMinutes } from './time.js';

/**
 * British Railway network map V2.0.0. Positions are those of the game's poster, 2000 units wide.
 * Every branch is a run of stations ['Name', x, y] and bends [x, y].
 */
export const LINES = {
  intercity: { label: 'Intercity', colour: '#ffaf00' },
  commuter: { label: 'Commuter', colour: '#ff3333' },
  regional: { label: 'Regional', colour: '#00a8ff' },
  shuttle: { label: 'Shuttle', colour: '#bb8cff' },
};
const LINE_OF = { Intercity: 'intercity', Commuter: 'commuter', Shuttle: 'shuttle', Regional: 'regional', Semifast: 'regional' };

export const BRANCHES = [
  ['intercity', [['Avonhill Silverton', 175, 288], [232, 345], ['Worham', 529, 345], [597, 345], ['Fleetwood', 714, 462], ['Belmond Green', 784, 532], ['Leaton', 893, 641], ['Fortis Green', 991, 739], ['Mill Bridge', 1130, 878], [1269, 1016], ['Brynmouth', 1295, 1016], ['Lisgarren', 1493, 1016], ['Gwithen', 1559, 1016], ['St Celyn', 1626, 1016], ['Pencarn', 1692, 1016]]],
  ['intercity', [['Leaton', 893, 641], [905, 653], [951, 653], ['Freston Junction', 1048, 556], ['Hulme Heath', 1189, 415], [1330, 274], ['Norrington', 1516, 274], ['Wallsend', 1714, 274], ['Cuffley', 1913, 274]]],
  ['intercity', [['Leaton', 893, 641], [866, 614], [546, 614], ['Abbey Road', 421, 739], ['Victoria Docks', 284, 876]]],
  ['regional', [['Avonhill Silverton', 162, 301], [224, 363], ['Tuffnell Town', 290, 363], ['Thornfield Mainline', 433, 363], ['Worham', 529, 363], [589, 363], ['Kenwood Palace', 631, 405], ['Hawley', 666, 440], ['Fleetwood', 701, 475], ['Belmond Green', 771, 545], ['Leaton', 880, 653], ['Fortis Green', 978, 752], ['Elmtree House', 1024, 798], ['Northcote', 1071, 845], ['Mill Bridge', 1117, 892], ['Saltcombe', 1202, 976], [1261, 1035], ['Brynmouth', 1295, 1035], ['St Porthen Ferry Road', 1361, 1035], ['Lanlowen', 1427, 1035], ['Lisgarren', 1493, 1035], ['Gwithen', 1559, 1035], ['St Celyn', 1626, 1035], ['Pencarn', 1692, 1035]]],
  ['regional', [['Leaton', 880, 653], [899, 672], [957, 672], ['Palmers Way', 1015, 614], ['Freston Junction', 1062, 568], ['Forestdale', 1108, 521], ['Astley', 1155, 475], ['Hulme Heath', 1202, 428], [1338, 292], ['Stirling Street', 1416, 292], ['Norrington', 1516, 292], ['Ive', 1616, 292], ['Wallsend', 1715, 292], ['Ashby-in-Kirkside', 1814, 292], ['Cuffley', 1913, 292]]],
  ['regional', [['Hulme Heath', 1202, 428], [1296, 334], ['West Norrington', 1296, 395], ['Bramleigh', 1296, 461], ['Cressford', 1296, 527], ['Stonebrook Town', 1296, 593]]],
  ['regional', [['Fortis Green', 978, 752], [989, 763], ['Beckford', 1101, 763], ['Langstead', 1201, 763], ['Mereford', 1300, 763], ['Fairholt', 1399, 763]]],
  ['regional', [['Mill Bridge', 1117, 892], [1143, 918], [1143, 979], ['Rosebury Park', 1120, 1002], ['Eldford', 1092, 1030], ['Arkley', 1065, 1057], ['Fayre', 1037, 1085]]],
  ['regional', [['Leaton', 880, 653], [859, 632], ['Meryon', 699, 632], [554, 632], ['Whetstone', 497, 689], ['Abbey Road', 434, 752], ['Longbow Beach', 370, 816], ['Victoria Docks', 297, 889], ['Victoria Harbour', 226, 960]]],
  ['regional', [['Meryon', 699, 632], [595, 632], ['Broomfield', 595, 777], [595, 889], [538, 946], [495, 946], ['Russell Lane', 477, 928]]],
  ['regional', [['Abbey Road', 434, 752], [411, 775], [411, 862], ['Longbow', 442, 893], ['Russell Lane', 477, 928], ['Osidge Hill', 533, 984], ['Ashdean Bridge', 568, 1019], ['Ashdean', 603, 1054]]],
  ['regional', [['Victoria Docks', 297, 889], [324, 862], [411, 862], ['Longbow', 442, 893]]],
  ['regional', [['Victoria Docks', 297, 889], [283, 903], ['Newhurst', 283, 1018], ['Syde-on-Sea', 283, 1076]]],
  ['commuter', [['Avonhill Silverton', 149, 314], [217, 382], ['Tuffnell Town', 290, 382], ['Thornfield Mainline', 434, 382], ['Worham', 529, 382], [580, 382], ['Kenwood Palace', 617, 419], ['Hawley', 653, 454], ['Fleetwood', 687, 488], ['Rowton', 723, 524], ['Belmond Green', 757, 558], ['Bawtry Road', 792, 593], ['Leaton', 866, 667], ['Henley Park', 925, 726], ['Fortis Green', 964, 765], [981, 782], ['Beckford', 1101, 782], ['Langstead', 1201, 782], ['Mereford', 1299, 782], ['Fairholt', 1399, 782]]],
  ['commuter', [['Avonhill Maycross', 201, 682], ['New Street', 201, 629], ['Durnham Road', 201, 575], ['Barnsbury & Holloway', 201, 523], ['Union Street', 201, 470], [201, 414], ['Tuffnell Town', 290, 414], ['Islington Square', 361, 414], ['Thornfield West', 434, 414], [455, 414], [487, 382], ['Worham', 529, 382]]],
  ['shuttle', [['Victoria Harbour', 239, 973], ['Victoria Docks', 310, 902], [332, 880], [403, 880], ['Longbow', 429, 906]]],
  ['shuttle', [['Mill Bridge', 1105, 904], ['Saltcombe', 1189, 989], [1253, 1053], ['Brynmouth', 1295, 1053]]],
  ['shuttle', [['Mill Bridge', 1105, 904], [1127, 926], [1127, 968], ['Rosebury Park', 1107, 988], ['Eldford', 1080, 1016], ['Arkley', 1053, 1043], ['Fayre', 1024, 1072]]],
];

export const isStation = (point) => typeof point[0] === 'string';
/** Places on timetables that are not on the map. */
export const DEPOTS = ['Bowes Green TMC'];
export const STATIONS = [...new Set(BRANCHES.flatMap(([, points]) => points.filter(isStation).map((p) => p[0])))];

const ALIASES = { thornfield: 'Thornfield Mainline', stporthen: 'St Porthen Ferry Road' };
const byLetters = new Map(STATIONS.map((s) => [letters(s), s]));
/** The station on the map with this name as written in a timetable, or null. */
export const findStation = (name) => byLetters.get(letters(name)) ?? ALIASES[letters(name)] ?? bestMatch(name, STATIONS, 0.85) ?? null;

// Station -> its neighbours, with the exact track between them.
const graph = new Map(STATIONS.map((s) => [s, []]));
const size = (points) => points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);
for (const [line, points] of BRANCHES) {
  let from = null;
  let track = [];
  for (const p of points) {
    const at = isStation(p) ? p.slice(1) : p;
    track.push(at);
    if (!isStation(p)) continue;
    if (from) {
      const length = size(track);
      graph.get(from).push({ to: p[0], line, track, length });
      graph.get(p[0]).push({ to: from, line, track: track.toReversed(), length });
    }
    from = p[0];
    track = [at];
  }
}

const routes = new Map();
/** The track from one station to another as points, along the service's own colour where it can. */
export function route(from, to, service) {
  const own = LINE_OF[service] ?? 'regional';
  const key = `${from}|${to}|${own}`;
  if (routes.has(key)) return routes.get(key);
  const best = new Map([[from, { cost: 0, points: [], stations: [from] }]]);
  const open = new Set([from]);
  while (open.size) {
    const here = [...open].reduce((a, b) => (best.get(a).cost <= best.get(b).cost ? a : b));
    open.delete(here);
    const so = best.get(here);
    if (here === to) break;
    for (const e of graph.get(here) ?? []) {
      const cost = so.cost + e.length * (e.line === own ? 1 : 1.3);
      if (cost >= (best.get(e.to)?.cost ?? Infinity)) continue;
      best.set(e.to, { cost, points: [...so.points, ...e.track], stations: [...so.stations, e.to] });
      open.add(e.to);
    }
  }
  const found = best.get(to) ?? null;
  routes.set(key, found);
  return found;
}

/** Where a station sits for a service: on its own colour if it calls there. */
export function stationPoint(name, service) {
  const own = LINE_OF[service] ?? 'regional';
  let first = null;
  for (const [line, points] of BRANCHES) {
    const p = points.find((q) => q[0] === name);
    if (p && line === own) return p.slice(1);
    if (p) first ??= p.slice(1);
  }
  return first;
}

/** Minutes from b to a on a clock that wraps at midnight. */
const apart = (a, b) => ((((a - b + 720) % 1440) + 1440) % 1440) - 720;
/** Timetables only hold departures; trains are taken to stand this long before leaving. */
const DWELL = 0.5;

/**
 * Estimates where a train is from its timetable, delay and next station.
 * Returns { x, y, angle, at } or { x, y, angle, from, to }, or null if none of its stations are on the map.
 */
export function trainPosition({ service, stops, next, clockOffset = 0, skipped = false }, now = Date.now()) {
  const known = stops.map((s, i) => ({ i, name: findStation(s.name), pass: s.pass, leaves: s.time + s.delay })).filter((s) => s.name);
  if (!known.length) return null;
  const clock = ukMinutes(now) + clockOffset + ((now / 1000) % 60) / 60;
  const ahead = known.find((s) => s.i >= next || !isBehind(stops, next, s.i, Math.floor(clock)));
  const behind = known.findLast((s) => s.i < (ahead?.i ?? next));
  const standing = (s) => {
    const [x, y] = stationPoint(s.name, service);
    return { x, y, angle: null, at: s.name };
  };
  if (!ahead) return standing(behind);
  if (!behind || behind.name === ahead.name) return standing(ahead);
  const path = route(behind.name, ahead.name, service);
  if (!path) return standing(ahead);

  // Moved on by the clock: that happens when the departure minute ends, not when it starts.
  const left = behind.leaves + (skipped || behind.pass ? 1 : 0);
  const travel = Math.max(0.5, apart(ahead.leaves + (ahead.pass ? 1 : 0), left) - (ahead.pass ? 0 : DWELL));
  const done = Math.min(1, Math.max(0, apart(clock, left) / travel));
  if (done === 1) return standing(ahead);
  let rest = size(path.points) * done;
  for (let i = 1; i < path.points.length; i++) {
    const [a, b] = [path.points[i - 1], path.points[i]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length && rest <= length) {
      const k = rest / length;
      return { x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k, angle: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI, from: behind.name, to: ahead.name };
    }
    rest -= length;
  }
  return standing(ahead);
}
