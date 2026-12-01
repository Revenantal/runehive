import { setTimeout as delay } from 'node:timers/promises';

/** Keeps the session idle until the host stops the script. */
export async function run(_player, signal) {
  while (!signal.aborted) {
    try {
      await delay(2147483647, undefined, { signal });
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }
}
