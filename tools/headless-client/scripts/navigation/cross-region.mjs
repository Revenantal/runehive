import { setTimeout as delay } from 'node:timers/promises';
import { run as idle } from '../general/idle.mjs';

const region = 64;
const step = 6;
const beyond = 8;
const maxSteps = 24;

/** The nearest region edge and the unit direction that crosses it, from an observed tile. */
function nearestCrossing(tile) {
  const options = [
    { dx: -1, dz: 0, gap: tile.x % region, edge: tile.x - (tile.x % region) },
    { dx: 1, dz: 0, gap: region - (tile.x % region), edge: tile.x - (tile.x % region) + region },
    { dx: 0, dz: -1, gap: tile.z % region, edge: tile.z - (tile.z % region) },
    { dx: 0, dz: 1, gap: region - (tile.z % region), edge: tile.z - (tile.z % region) + region },
  ];
  return options.sort((a, b) => a.gap - b.gap)[0];
}

/**
 * Walks in short legs toward the nearest 64-tile region edge and a few tiles beyond it, so the
 * host's walking assets must refresh mid-walk, then idles. A leg refused before sending is
 * retried briefly (assets may be refreshing) and a leg that was sent but not confirmed stops
 * the walk. It never goes off the path to avoid an obstacle.
 */
export async function run(player, signal) {
  const start = player.position();
  if (start.status !== 'known') return idle(player, signal);
  const { dx, dz, gap } = nearestCrossing(start.tile);
  const total = gap + beyond;
  for (let travelled = 0; travelled < total && !signal.aborted;) {
    const here = player.position();
    if (here.status !== 'known') break;
    const distance = Math.min(step, total - travelled);
    const target = {
      x: here.tile.x + dx * distance,
      z: here.tile.z + dz * distance,
      level: here.tile.level,
    };
    let outcome;
    for (let attempt = 0; attempt < 8 && !signal.aborted; attempt++) {
      outcome = await player.walkTo(target, AbortSignal.any([signal, AbortSignal.timeout(30000)]));
      if (outcome.requestSent || outcome.reason === 'action-unresolved') break;
      // Refused before sending: walking assets may still be refreshing across the edge.
      await delay(2000, undefined, { signal }).catch(() => {});
    }
    if (outcome?.status !== 'completed') break;
    travelled += distance;
    if (travelled > maxSteps * step) break;
  }
  return idle(player, signal);
}
