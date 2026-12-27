const apart = (a, b) => ((((a - b + 720) % 1440) + 1440) % 1440) - 720;

/**
 * Why the train should not leave this station yet, in sentences for the guard; empty if nothing is
 * known against it. clock: the game's minutes since midnight, second: seconds past that minute.
 */
export function departWarnings(room, index, clock, second = 0) {
  const stop = room.stops[index];
  if (!stop) return [];
  const why = [];
  if (room.doors === true) why.push('The doors still show as open.');
  if (room.signal?.aspect === 'red' && (room.signal.distance === null || room.signal.distance <= 0.4)) why.push(`The signal ahead${room.signal.name ? ` (${room.signal.name})` : ''} is red.`);
  const left = apart(stop.time + stop.delay, clock) * 60 - second;
  if (index === room.next && left > 30) why.push(left < 90 ? `Departure is only in ${left} seconds.` : `Departure is only in ${Math.round(left / 60)} minutes.`);
  if (index > room.next) why.push('The train has not reached this station yet.');
  return why;
}
