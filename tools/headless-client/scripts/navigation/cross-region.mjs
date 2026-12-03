import { setTimeout as delay } from 'node:timers/promises';
import { run as idle } from '../general/idle.mjs';

const region = 64;
const step = 6;
const beyond = 8;
/** Refusals that mean "not ready yet", as opposed to a route the scene does not have. */
const transient = new Set(['walking-not-prepared', 'scene-or-position-unavailable']);

/** The four region edges as unit directions, nearest first, with the tiles to reach each. */
function crossings(tile) {
  const x = tile.x % region;
  const z = tile.z % region;
  return [
    { dx: -1, dz: 0, gap: x },
    { dx: 1, dz: 0, gap: region - x },
    { dx: 0, dz: -1, gap: z },
    { dx: 0, dz: 1, gap: region - z },
  ].sort((a, b) => a.gap - b.gap);
}

/** One leg toward a direction; waits briefly only for refusals that are not about the route. */
async function leg(player, signal, direction, distance) {
  const here = player.position();
  if (here.status !== 'known') return { status: 'unknown', reason: 'position-unknown' };
  const target = {
    x: here.tile.x + direction.dx * distance,
    z: here.tile.z + direction.dz * distance,
    level: here.tile.level,
  };
  let outcome;
  for (let attempt = 0; attempt < 8 && !signal.aborted; attempt++) {
    outcome = await player.walkTo(target, AbortSignal.any([signal, AbortSignal.timeout(30000)]));
    if (outcome.requestSent || !transient.has(outcome.reason)) break;
    // Walking assets may still be refreshing across the edge.
    await delay(2000, undefined, { signal }).catch(() => {});
  }
  return outcome ?? { status: 'unknown', reason: 'cancelled' };
}

/**
 * Walks in short legs toward a 64-tile region edge and a few tiles beyond it, so the host's
 * walking assets must refresh mid-walk, then idles. The nearest edge is tried first; if its first
 * leg has no route in the scene, the next edge is tried. A leg that was sent but not confirmed
 * stops the walk, and the script never leaves its straight line to get around an obstacle.
 */
export async function run(player, signal) {
  const start = player.position();
  if (start.status !== 'known') return idle(player, signal);
  for (const direction of crossings(start.tile)) {
    if (signal.aborted) break;
    const total = direction.gap + beyond;
    let travelled = 0;
    const first = await leg(player, signal, direction, Math.min(step, total));
    if (first.status === 'completed') travelled += Math.min(step, total);
    else if (first.requestSent) break;
    else continue;
    while (travelled < total && !signal.aborted) {
      const distance = Math.min(step, total - travelled);
      const outcome = await leg(player, signal, direction, distance);
      if (outcome.status !== 'completed') break;
      travelled += distance;
    }
    break;
  }
  return idle(player, signal);
}
