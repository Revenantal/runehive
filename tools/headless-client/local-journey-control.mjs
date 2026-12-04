import { setTimeout as delay } from 'node:timers/promises';
import { JourneyRunner } from '../../packages/headless-client/src/navigation/journey-runner.ts';
import { createLocalJourneyOperations } from '../../packages/headless-client/src/navigation/local-journey.ts';

/** Creates one host-owned local journey at a time using already-gated, durably tracked actions. */
export function createLocalJourneyControl({ session, player, signal }) {
  let active = false;
  const executor = createLocalJourneyOperations({
    position: () => player.position(),
    nearbyLocations: () => player.nearbyLocations(),
    walkTo: (target, deadline) => player.walkTo(target, deadline),
    interact: (target, option, deadline) => player.interact(target, option, deadline),
    // The planner is separately supplied by the host session; these ports are not used here.
    assets: () => null,
    scene: () => null,
    journal: () => ({ status: 'stale' }),
  });
  /** Starts a bounded local journey, returning host-only cancellation and progress handles. */
  function start(destination, maxActions = 32, callerSignal, interaction = false) {
    if (callerSignal !== undefined && !(callerSignal instanceof AbortSignal))
      throw new Error('INVALID_JOURNEY_SIGNAL');
    if (active) throw new Error('JOURNEY_ALREADY_ACTIVE');
    if (
      !destination ||
      !Number.isSafeInteger(destination.x) ||
      !Number.isSafeInteger(destination.z) ||
      destination.x < 0 ||
      destination.x > 16383 ||
      destination.z < 0 ||
      destination.z > 16383 ||
      !Number.isSafeInteger(destination.level) ||
      destination.level < 0 ||
      destination.level > 3
    )
      throw new Error('INVALID_JOURNEY_DESTINATION');
    if (!Number.isSafeInteger(maxActions) || maxActions < 1 || maxActions > 256)
      throw new Error('INVALID_JOURNEY_BUDGET');
    const cancel = new AbortController();
    let actionsStarted = 0;
    const runner = new JourneyRunner({
      plan: (target) => session.planLocalJourney(target, interaction),
      waitForScene: (deadline) => delay(100, undefined, { signal: deadline }),
      execute: (step, deadline) => {
        actionsStarted++;
        return executor.execute(step, deadline);
      },
    });
    active = true;
    const deadline = AbortSignal.any([
      cancel.signal,
      ...(signal ? [signal] : []),
      ...(callerSignal ? [callerSignal] : []),
    ]);
    const done = runner.run({ ...destination }, deadline, maxActions).finally(() => {
      active = false;
    });
    return Object.freeze({
      done,
      actionsStarted: () => actionsStarted,
      progress: (after = 0) => runner.progress.read(after),
      cancel: () => cancel.abort(),
    });
  }
  return Object.freeze({ start, busy: () => active });
}
