import { setTimeout as delay } from 'node:timers/promises';
import { run as observePosition } from './observe-position.mjs';

/** Tries one nearby tree option, then stays idle. */
export async function run(player, signal) {
  let trees = [];
  for (let attempt = 0; attempt < 30 && !signal.aborted; attempt++) {
    const view = player.nearbyLocations();
    if (view.status === 'known') {
      trees = view.locations.filter(
        (location) =>
          /tree/i.test(location.name) && location.options.some((o) => /chop/i.test(o.label)),
      );
      break;
    }
    await delay(500, undefined, { signal }).catch(() => {});
  }
  for (const tree of trees.slice(0, 3)) {
    const option = tree.options.find((o) => /chop/i.test(o.label));
    const outcome = await player.interact(
      tree,
      option.number,
      AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    );
    // Only a refusal that sent nothing may try the next tree.
    if (outcome.requestSent || outcome.reason === 'action-unresolved') break;
  }
  return observePosition(player, signal);
}
