import { actionMethods } from './action-gate.mjs';
import { createLocalJourneyControl } from './local-journey-control.mjs';

/** Adds local navigation without allowing a concurrent active-script action to bypass its journey. */
export function withLocalJourney({ session, player, signal }) {
  const control = createLocalJourneyControl({ session, player, signal });
  let last = null;
  const wrapped = { ...player };
  for (const name of actionMethods) {
    if (typeof player[name] !== 'function') continue;
    wrapped[name] = (...args) => {
      if (control.busy()) throw new Error('JOURNEY_ALREADY_ACTIVE');
      return player[name](...args);
    };
  }
  // The ordinary client walks to a target, and so does `interact`; when the target is not reachable
  // in the observed scene, approach it with the navigation engine (doors included) and try again.
  if (typeof player.interact === 'function') {
    /** Sent-free refusals that only mean the target is not yet within the observed scene's reach. */
    const needsApproach = (outcome) =>
      outcome?.requestSent === false && outcome.reason === 'no-route-in-scene';
    wrapped.interact = async (target, option, deadline) => {
      if (control.busy()) throw new Error('JOURNEY_ALREADY_ACTIVE');
      let result = await player.interact(target, option, deadline);
      for (let leg = 0; leg < 4 && needsApproach(result) && !deadline?.aborted; leg++) {
        const tile = target?.tile;
        if (!tile) break;
        const approach = control.start({ x: tile.x, z: tile.z, level: tile.level }, 48, deadline);
        const outcome = await approach.done;
        if (outcome.status === 'cancelled') break;
        // A sent action that is not confirmed, or a refusing door, must not be followed by another.
        const settled =
          outcome.status === 'completed' ||
          (outcome.status === 'unknown' &&
            [
              'no-route-in-observed-scene',
              'action-budget-exhausted',
              'no-progress-detected',
            ].includes(outcome.reason));
        if (!settled)
          return {
            status: 'unknown',
            reason: `approach-${outcome.status}-${outcome.reason}`.slice(0, 100),
            requestSent: false,
            evidence: [],
          };
        const again = await player.interact(target, option, deadline);
        if (needsApproach(again) && !again.requestSent) {
          result = again;
          // No nearer than before: another approach would repeat the same plan.
          if (
            outcome.reason === 'no-route-in-observed-scene' ||
            outcome.reason === 'no-progress-detected'
          )
            break;
          continue;
        }
        return again;
      }
      return result;
    };
  }
  wrapped.navigateTo = (destination, deadline) => {
    if (!(deadline instanceof AbortSignal)) throw new Error('INVALID_JOURNEY_SIGNAL');
    last = control.start(destination, 96, deadline);
    return last.done;
  };
  wrapped.navigationProgress = (after = 0) =>
    last ? { status: 'available', ...last.progress(after) } : { status: 'unavailable' };
  wrapped.cancelNavigation = () => {
    if (!last || !control.busy()) return false;
    last.cancel();
    return true;
  };
  return Object.freeze({
    player: Object.freeze(wrapped),
    stop: async () => {
      if (!last || !control.busy()) return;
      last.cancel();
      await last.done;
    },
  });
}
