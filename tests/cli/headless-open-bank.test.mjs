import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from '../../tools/headless-client/scripts/general/open-bank.mjs';

function setup(result = { status: 'completed', requestSent: true }) {
  let sent = 0;
  const booth = {
    name: 'Bank booth',
    id: 9,
    tile: { x: 11, z: 10, level: 0 },
    options: [{ label: 'Use-quickly', number: 2 }],
  };
  const player = {
    containers: () => ({
      status: 'known',
      interfaceId: sent && result.status === 'completed' ? 5292 : -1,
    }),
    nearbyLocations: () => ({ status: 'known', locations: [booth] }),
    interact: async (target, option, signal, policy) => {
      sent++;
      assert.deepEqual(target, booth);
      assert.equal(option, 2);
      assert.equal(signal.aborted, false);
      assert.deepEqual(policy, { until: 'main-interface-changed' });
      return result;
    },
  };
  return { player, count: () => sent };
}

test('opens bank once using an observed booth option', async () => {
  const { player, count } = setup();
  assert.equal((await run(player, new AbortController().signal)).status, 'success');
  assert.equal(count(), 1);
});

test('does not retry unknown interaction', async () => {
  const { player, count } = setup({ status: 'unknown', requestSent: true });
  assert.equal((await run(player, new AbortController().signal)).status, 'warning');
  assert.equal(count(), 1);
});

test('refuses absent booth or cancellation unsent', async () => {
  for (const kind of ['absent', 'cancel']) {
    const { player, count } = setup();
    if (kind === 'absent') player.nearbyLocations = () => ({ status: 'known', locations: [] });
    const controller = new AbortController();
    if (kind === 'cancel') controller.abort();
    assert.equal((await run(player, controller.signal)).status, 'warning');
    assert.equal(count(), 0);
  }
});
