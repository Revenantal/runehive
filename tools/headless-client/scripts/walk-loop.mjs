import { setTimeout as delay } from 'node:timers/promises';
/** Repeatedly requests walks two tiles away and back until stopped. */
export async function run(player, signal) {
  const start = player.position();
  if (start.status !== 'known') return;
  const origin = start.tile;
  // Walking is currently planned only inside the character's own 8x8 zone, so go north unless
  // that would leave it, and south otherwise.
  const forward = { ...origin, z: origin.z + (origin.z % 8 <= 5 ? 2 : -2) };
  while (!signal.aborted) {
    for (const destination of [forward, origin]) {
      if (signal.aborted) return;
      await player.walkTo(destination, AbortSignal.any([signal, AbortSignal.timeout(20000)]));
      if (signal.aborted) return;
      await delay(2000);
    }
  }
}
