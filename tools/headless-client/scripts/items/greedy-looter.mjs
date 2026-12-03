import { setTimeout as delay } from 'node:timers/promises';
import { run as idle } from '../general/idle.mjs';

const backpackSlots = 28;
const scanMs = 1000;
const maxDoorOpenings = 6;
const maxTransientWaits = 15;
/** Unsent refusals that mean "not ready yet", such as the scene just changed. */
const transient = new Set([
  'scene-or-position-unavailable',
  'state-changed-before-request',
  'walking-not-prepared',
]);

/** Keys a ground stack by item and tile, so a refused one is skipped rather than retried. */
const keyOf = (stack) => `${stack.item}@${stack.tile.x},${stack.tile.z},${stack.tile.level}`;
/** Keys a location by id and tile, so each door is tried at most once. */
const doorKey = (door) => `${door.id}@${door.tile.x},${door.tile.z},${door.tile.level}`;
/** A door or gate, not a trapdoor: a trapdoor changes level and is not a way through a wall. */
const isDoor = (object) => /\b(door|gate)\b/i.test(object.name ?? '');
const near = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/**
 * Opens the closed door nearest to a stack that could not be reached, once per door. Returns
 * `opened` when the door was seen to change, `failed` when a door was tried without that,
 * `uncertain` when a sent request is unconfirmed, and `none` when no untried door is in view.
 */
async function openDoorToward(player, signal, stack, tried) {
  const view = player.nearbyObjects({ kind: 'location' });
  if (view.status !== 'known' || !view.sources.locations) return 'none';
  const door = view.objects
    .filter(
      (object) =>
        isDoor(object) &&
        !tried.has(doorKey(object)) &&
        object.options.some((o) => /^open$/i.test(o.label)),
    )
    .sort((a, b) => near(a.tile, stack.tile) - near(b.tile, stack.tile))[0];
  if (!door) return 'none';
  tried.add(doorKey(door));
  const open = door.options.find((o) => /^open$/i.test(o.label));
  const outcome = await player.interact(
    door,
    open.number,
    AbortSignal.any([signal, AbortSignal.timeout(20000)]),
  );
  if (outcome.status === 'completed') return 'opened';
  // The server said it cannot reach this door, which ends that attempt; try another.
  if (outcome.reason === 'cannot-reach-reported') return 'failed';
  return outcome.requestSent || outcome.reason === 'action-unresolved' ? 'uncertain' : 'failed';
}

/**
 * Greedily takes every nearby dropped item, nearest first, for as long as the backpack has a
 * free slot. A stack with no route may be behind a closed door, so the nearest unopened door to
 * it is opened (at most a few) before it is tried again; otherwise it is skipped. An outcome that
 * is not confirmed stops looting, since the earlier request may still be in effect. Then it idles.
 */
export async function run(player, signal) {
  const skipped = new Set();
  const doorsTried = new Set();
  let transientWaits = 0;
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
    if (outcome.status === 'completed') {
      transientWaits = 0;
      continue;
    }
    // Right after a door or other scene change the model needs a moment to become current again.
    if (
      !outcome.requestSent &&
      transient.has(outcome.reason) &&
      transientWaits < maxTransientWaits
    ) {
      transientWaits++;
      await delay(scanMs, undefined, { signal }).catch(() => {});
      continue;
    }
    // The server saying it cannot reach the item ends that attempt, so just skip the stack.
    if (outcome.reason === 'cannot-reach-reported') {
      skipped.add(keyOf(stack));
      continue;
    }
    if (outcome.requestSent || outcome.reason === 'action-unresolved') break;
    if (outcome.reason === 'no-route-in-scene' && doorsTried.size < maxDoorOpenings) {
      const door = await openDoorToward(player, signal, stack, doorsTried);
      if (door === 'uncertain') break;
      // After a door was tried, look at the stack again; the route may exist now.
      if (door === 'opened' || door === 'failed') continue;
    }
    skipped.add(keyOf(stack));
  }
  return idle(player, signal);
}
