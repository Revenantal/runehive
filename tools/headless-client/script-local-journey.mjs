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
