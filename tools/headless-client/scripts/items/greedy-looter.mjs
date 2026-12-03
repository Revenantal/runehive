import { setTimeout as delay } from 'node:timers/promises';
import { run as idle } from '../general/idle.mjs';

const backpackSlots = 28;
const scanMs = 1000;

/** Keys a ground stack by item and tile, so a refused one is skipped rather than retried. */
const keyOf = (stack) => `${stack.item}@${stack.tile.x},${stack.tile.z},${stack.tile.level}`;

/**
 * Greedily takes every nearby dropped item, nearest first, for as long as the backpack has a
 * free slot. A stack the client refuses before sending is skipped; an outcome that is not
 * confirmed stops looting, since the earlier request may still be in effect. Then it idles.
 */
export async function run(player, signal) {
  const skipped = new Set();
  while (!signal.aborted) {
    const backpack = player.inventory().backpack;
    if (backpack.status !== 'known' || backpack.slots.length >= backpackSlots) break;
    const view = player.nearbyObjects({ kind: 'ground-item' });
    const stack =
      view.status === 'known' && view.sources.groundItems
        ? view.objects.find(
            (object) =>
              !skipped.has(keyOf(object)) && object.options.some((o) => /^take$/i.test(o.label)),
          )
        : undefined;
    if (!stack) {
      await delay(scanMs, undefined, { signal }).catch(() => {});
      continue;
    }
    const take = stack.options.find((option) => /^take$/i.test(option.label));
    const outcome = await player.interact(
      stack,
      take.number,
      AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    );
    if (outcome.status === 'completed') continue;
    if (outcome.requestSent || outcome.reason === 'action-unresolved') break;
    skipped.add(keyOf(stack));
  }
  return idle(player, signal);
}
