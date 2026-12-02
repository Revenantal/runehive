import { setTimeout as delay } from 'node:timers/promises';

/** Walks two tiles north and south repeatedly until stopped. */
export async function run(player, signal) {
  while (!signal.aborted) {
    const north = player.position().tile;
    await player.walkTo({ ...north, z: north.z + 2 }, signal);
    await delay(2000, undefined, { signal });
    const south = player.position().tile;
    await player.walkTo({ ...south, z: south.z - 2 }, signal);
    await delay(2000, undefined, { signal });
  }
}
