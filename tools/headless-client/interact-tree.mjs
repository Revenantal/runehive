import { setTimeout as delay } from 'node:timers/promises';
import { run as observePosition } from './observe-position.mjs';

/** Describes one piece of reported evidence for the event log. */
function describe(item) {
  if (item.kind === 'message') return `message: ${item.text}`;
  if (item.kind === 'experience')
    return `experience: skill ${item.skill} ${item.before} -> ${item.after}`;
  if (item.kind === 'inventory')
    return `backpack slot ${item.slot}: item ${item.before.item ?? 'none'} x${item.before.count} -> item ${item.after.item ?? 'none'} x${item.after.count}`;
  return `target changed: id ${item.before} -> ${item.after ?? 'removed'}`;
}

/** Tries one nearby tree option, reports evidence, then keeps observing. */
export async function run(player, reporter, signal) {
  reporter.setStep('Looking for a nearby tree with a chop option');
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
  reporter.record(`Observed ${trees.length} nearby tree(s) with a chop option`);
  for (const tree of trees.slice(0, 3)) {
    const option = tree.options.find((o) => /chop/i.test(o.label));
    reporter.setStep(`${option.label} the ${tree.name} at (${tree.tile.x}, ${tree.tile.z})`);
    reporter.record(
      `Request: option ${option.number} (${option.label}); success needs an observed outcome`,
    );
    const outcome = await player.interact(
      tree,
      option.number,
      AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    );
    for (const item of outcome.evidence) reporter.record(describe(item));
    reporter.record(
      `Interaction: ${outcome.status} (${outcome.reason})`,
      outcome.status === 'completed' ? 'success' : 'warning',
    );
    // Only a refusal that sent nothing may try the next tree.
    if (outcome.requestSent || outcome.reason === 'action-unresolved') break;
  }
  return observePosition(player, reporter, signal);
}
