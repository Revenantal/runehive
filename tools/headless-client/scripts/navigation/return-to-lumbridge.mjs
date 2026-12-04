/**
 * Heads back to the spawn courtyard of Lumbridge with a small explorer on top of `navigateTo`.
 *
 * The engine only approaches a far destination through what the character can see, so it can end
 * in a dead end. This script is the caller's half of that bargain: it remembers the places it has
 * started from, avoids repeating them, and tries waypoints at other bearings when the engine hands
 * back. It stops, rather than guesses, on any uncertain outcome.
 */
const destination = { x: 3222, z: 3221, level: 0 };
const maxCalls = 60;
const maxMinutes = 20;
const legSeconds = 150;
// Outcomes after which the character did not move on an unconfirmed action, so another waypoint is safe.
const handBack = new Set([
  'no-route-in-observed-scene',
  'action-budget-exhausted',
  'no-progress-detected',
]);

/** Buckets a tile so nearby starts count as the same place. */
const bucket = (tile) => `${Math.floor(tile.x / 6)},${Math.floor(tile.z / 6)}`;

/** Waypoints at several bearings from `from`, nearest the bearing to the goal first. */
export function waypoints(from, goal, visited) {
  const dx = goal.x - from.x;
  const dz = goal.z - from.z;
  const length = Math.hypot(dx, dz) || 1;
  const heading = Math.atan2(dz, dx);
  const list = [{ x: goal.x, z: goal.z, level: from.level }];
  for (const turn of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8, Math.PI]) {
    for (const reach of [Math.min(30, length), 14]) {
      const angle = heading + turn;
      const x = Math.round(from.x + Math.cos(angle) * reach);
      const z = Math.round(from.z + Math.sin(angle) * reach);
      if (x < 0 || z < 0 || x > 16383 || z > 16383) continue;
      list.push({ x, z, level: from.level });
    }
  }
  return list.filter((target, index) => index === 0 || !visited.has(bucket(target)));
}

/** Runs the return trip within fixed call and time budgets. */
export async function run(player, signal) {
  const started = Date.now();
  const visited = new Map();
  let calls = 0;
  let last = 'none';
  const here = () => {
    const position = player.position();
    return position.status === 'known' ? position.tile : null;
  };
  while (calls < maxCalls && Date.now() - started < maxMinutes * 60000 && !signal.aborted) {
    const start = here();
    if (!start) return { status: 'warning', message: `Position lost after ${calls} calls` };
    if (start.x === destination.x && start.z === destination.z && start.level === destination.level)
      return { message: `Back at Lumbridge in ${calls} calls` };
    if (start.level !== destination.level)
      return { status: 'warning', message: 'On another level; stairs are not supported' };
    const key = bucket(start);
    visited.set(key, (visited.get(key) ?? 0) + 1);
    if (visited.get(key) > 3)
      return {
        status: 'warning',
        message: `Looping near ${start.x},${start.z} after ${calls} calls`,
      };
    let moved = false;
    for (const target of waypoints(start, destination, visited)) {
      calls++;
      const outcome = await player.navigateTo(
        target,
        AbortSignal.any([signal, AbortSignal.timeout(legSeconds * 1000)]),
      );
      last = `${outcome.status}/${outcome.reason}`;
      const after = here();
      if (!after) return { status: 'warning', message: `Position lost: ${last}` };
      moved = after.x !== start.x || after.z !== start.z || after.level !== start.level;
      if (outcome.status === 'cancelled')
        return { status: 'warning', message: `Cancelled at ${after.x},${after.z}` };
      if (outcome.status === 'unknown' && !handBack.has(outcome.reason))
        return { status: 'warning', message: `Stopped at ${after.x},${after.z}: ${last}` };
      if (moved || calls >= maxCalls) break;
    }
    if (!moved) {
      const end = here();
      return {
        status: 'warning',
        message: `Stuck at ${end.x},${end.z}: every waypoint handed back (${last})`,
      };
    }
  }
  const end = here();
  return {
    status: 'warning',
    message: `Budget ended at ${end?.x},${end?.z} after ${calls} calls (${last})`,
  };
}
