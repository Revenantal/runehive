import { run as observePosition } from './observe-position.mjs';

const distance = 3;
const directions = [
  ['north', 0, 1],
  ['east', 1, 0],
  ['south', 0, -1],
  ['west', -1, 0],
];

/** Walks to one nearby tile, then keeps observing until the host stops the script. */
export async function run(player, signal) {
  const start = player.position();
  if (start.status !== 'known') {
    return observePosition(player, signal);
  }
  for (const [, dx, dz] of directions) {
    const destination = {
      x: start.tile.x + dx * distance,
      z: start.tile.z + dz * distance,
      level: start.tile.level,
    };
    const outcome = await player.walkTo(
      destination,
      AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    );
    // A refusal that sent nothing may try another direction; anything else stops here.
    if (outcome.requestSent || outcome.reason === 'action-unresolved') break;
  }
  return observePosition(player, signal);
}
