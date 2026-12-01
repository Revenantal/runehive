import { setTimeout as delay } from 'node:timers/promises';
/** Repeatedly requests walks two tiles north and back until stopped. */
export async function run(player, signal) {
  const start = player.position();
  if (start.status !== 'known') return;
  const origin = start.tile;
  const forward = { ...origin, z: origin.z + 2 };
  while (!signal.aborted) {
    for (const destination of [forward, origin]) {
      if (signal.aborted) return;
      await player.walkTo(destination, AbortSignal.any([signal, AbortSignal.timeout(20000)]));
      if (signal.aborted) return;
      await delay(2000);
    }
  }
}
