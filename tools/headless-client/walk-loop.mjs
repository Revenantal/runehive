import { setTimeout as delay } from 'node:timers/promises';
import { run as idle } from './observe-position.mjs';

/** Walks two tiles north and back only while each arrival is confirmed. */
export async function run(player, signal) {
  const start = player.position();
  if (start.status !== 'known') return idle(player, signal);
  const origin = start.tile;
  const forward = { ...origin, z: origin.z + 2 };
  while (!signal.aborted) {
    for (const destination of [forward, origin]) {
      const outcome = await player.walkTo(
        destination,
        AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      );
      if (outcome.status !== 'completed') return idle(player, signal);
      try {
        await delay(2000, undefined, { signal });
      } catch (error) {
        if (!signal.aborted) throw error;
      }
      if (signal.aborted) return;
    }
  }
}
