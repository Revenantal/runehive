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
    wrapped.interact = async (target, option, deadline, policy) => {
      if (control.busy()) throw new Error('JOURNEY_ALREADY_ACTIVE');
      const noApproach = policy?.approach === false;
      const hostPolicy = noApproach
        ? Object.fromEntries(Object.entries(policy).filter(([key]) => key !== 'approach'))
        : policy;
      const effectivePolicy =
        hostPolicy && Object.keys(hostPolicy).length === 0 ? undefined : hostPolicy;
      let result = await player.interact(target, option, deadline, effectivePolicy);
      if (noApproach) return result;
      for (let leg = 0; leg < 4 && needsApproach(result) && !deadline?.aborted; leg++) {
        const tile = target?.tile;
        if (!tile) break;
        const approach = control.start(
          { x: tile.x, z: tile.z, level: tile.level },
          48,
          deadline,
          target.kind === 'ground-item',
        );
        last = approach;
        const outcome = await approach.done;
        // If planning alone found no route, no action can be unresolved: preserve the original
        // unsent refusal so a caller may consider a different item without replaying anything.
        if (
          outcome.status === 'unknown' &&
          outcome.reason === 'no-route-in-observed-scene' &&
          approach.actionsStarted() === 0
        )
          return result;
        // Even a planning failure can follow an interrupted sent walk. Only a completed journey
        // establishes enough to retry the original interaction without hiding that uncertainty.
        if (outcome.status !== 'completed')
          return {
            status: 'unknown',
            reason: `approach-${outcome.status}-${outcome.reason}`.slice(0, 100),
            requestSent: false,
            evidence: [],
          };
        const again = await player.interact(target, option, deadline, effectivePolicy);
        if (needsApproach(again) && !again.requestSent) {
          result = again;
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
  wrapped.cancelNavigation = async () => {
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
