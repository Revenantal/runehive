import { run as observePosition } from './observe-position.mjs';

const distance = 3;
const directions = [
  ['north', 0, 1],
  ['east', 1, 0],
  ['south', 0, -1],
  ['west', -1, 0],
];

/** Walks to one nearby tile, then keeps observing until the host stops the script. */
export async function run(player, reporter, signal) {
  const start = player.position();
  if (start.status !== 'known') {
    reporter.record('No known position; no walk was requested', 'warning');
    return observePosition(player, reporter, signal);
  }
  reporter.setPosition(start);
  for (const [name, dx, dz] of directions) {
    const destination = {
      x: start.tile.x + dx * distance,
      z: start.tile.z + dz * distance,
      level: start.tile.level,
    };
    reporter.setStep(`Walking ${distance} tiles ${name} to (${destination.x}, ${destination.z})`);
    reporter.record(`Request: ${name}; success is the exact destination being observed`);
    const outcome = await player.walkTo(
      destination,
      AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    );
    reporter.record(
      `Walk ${name}: ${outcome.status} (${outcome.reason})`,
      outcome.status === 'completed' ? 'success' : 'warning',
    );
    // A refusal that sent nothing may try another direction; anything else stops here.
    if (outcome.requestSent || outcome.reason === 'action-unresolved') break;
  }
  return observePosition(player, reporter, signal);
}
