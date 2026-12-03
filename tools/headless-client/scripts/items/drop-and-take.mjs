import { setTimeout as delay } from 'node:timers/promises';
import { run as idle } from '../general/idle.mjs';

const distance = 5;
const directions = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

/** Finds the dropped stack on the tile where it was dropped, among the nearby ground items. */
function findDropped(player, item, tile) {
  const view = player.nearbyObjects({ kind: 'ground-item' });
  if (view.status !== 'known' || !view.sources.groundItems) return null;
  return (
    view.objects.find(
      (object) =>
        object.item === item &&
        object.tile.x === tile.x &&
        object.tile.z === tile.z &&
        object.tile.level === tile.level,
    ) ?? null
  );
}

/**
 * Drops one backpack item, walks a few tiles away, looks the item up among nearby ground items,
 * walks back and takes it, then idles. Every step only continues if the one before completed.
 */
export async function run(player, signal) {
  const start = player.position();
  const backpack = player.inventory().backpack;
  const slot =
    start.status === 'known' && backpack.status === 'known'
      ? backpack.slots.find(
          (entry) => entry.name && entry.options?.some((o) => /^drop$/i.test(o.label)),
        )
      : null;
  if (!slot) return idle(player, signal);
  const drop = slot.options.find((entry) => /^drop$/i.test(entry.label));
  const dropped = await player.interactInventory(
    { slot: slot.slot, item: slot.item, option: drop.number },
    AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  );
  if (dropped.status !== 'completed') return idle(player, signal);
  // Walk away; a refusal that sent nothing may try another direction.
  for (const [dx, dz] of directions) {
    const walked = await player.walkTo(
      { x: start.tile.x + dx * distance, z: start.tile.z + dz * distance, level: start.tile.level },
      AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    );
    if (walked.status === 'completed') break;
    if (walked.requestSent || walked.reason === 'action-unresolved') return idle(player, signal);
  }
  // The server may take a moment to reveal the item to this character.
  let stack = null;
  for (let attempt = 0; attempt < 20 && !signal.aborted && !stack; attempt++) {
    stack = findDropped(player, slot.item, start.tile);
    if (!stack) await delay(500, undefined, { signal }).catch(() => {});
  }
  const take = stack?.options.find((entry) => /^take$/i.test(entry.label));
  if (stack && take)
    await player.interact(
      stack,
      take.number,
      AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    );
  return idle(player, signal);
}
