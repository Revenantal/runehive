import { setTimeout as delay } from 'node:timers/promises';

/** Reports supported position observations until the host stops the script. */
export async function run(player, reporter, signal) {
  reporter.setStep('Observing position; no movement or interaction is requested');
  let previous = '';
  while (!signal.aborted) {
    const position = player.position();
    const serialized = JSON.stringify(position);
    if (serialized !== previous) {
      reporter.setPosition(position);
      reporter.record(`Position observation: ${position.status}`);
      previous = serialized;
    }
    try {
      await delay(250, undefined, { signal });
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }
  reporter.setStep('Observation stopped');
}
