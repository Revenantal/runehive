import { setTimeout as delay } from 'node:timers/promises';

/** Waits for the server's run setting and energy to be observed, up to ten seconds. */
async function waitForRunState(player, signal) {
  for (let i = 0; i < 100 && !signal.aborted; i++) {
    if (player.runMode().status === 'known' && player.runEnergy().status === 'known') return true;
    await delay(100, undefined, { signal }).catch(() => {});
  }
  return false;
}

/** Switches the run setting once each way, then stops; never retries an uncertain request. */
export async function run(player, signal) {
  if (typeof player.setRunMode !== 'function')
    return { status: 'warning', message: 'Run control is unavailable in this script host.' };
  if (!(await waitForRunState(player, signal)))
    return { status: 'warning', message: 'Run setting or energy was not observed.' };
  const first = player.runMode().mode === 'run' ? 'walk' : 'run';
  const second = first === 'run' ? 'walk' : 'run';
  const energy = player.runEnergy().percent;
  for (const mode of [first, second]) {
    const outcome = await player.setRunMode(
      mode,
      AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    );
    if (outcome.status !== 'completed')
      return {
        status: 'warning',
        message: `Setting ${mode} at ${energy}% energy: ${outcome.reason}.`,
      };
    await delay(2000, undefined, { signal }).catch(() => {});
  }
  return { status: 'success', message: `Switched ${first} then ${second} at ${energy}% energy.` };
}
