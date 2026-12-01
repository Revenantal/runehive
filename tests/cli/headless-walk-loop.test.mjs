import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../../tools/headless-client/scripts/walk-loop.mjs';

test('walk loop alternates destinations even after uncertainty', async () => {
  const destinations = [];
  const controller = new AbortController();
  const player = {
    position: () => ({ status: 'known', tile: { x: 100, z: 200, level: 0 } }),
    walkTo: async (destination) => {
      destinations.push(destination);
      if (destinations.length === 3) controller.abort();
      return destinations.length === 1
        ? { status: 'unknown', reason: 'human-input-observed', requestSent: true }
        : { status: 'completed', reason: 'arrival-observed', requestSent: true };
    },
  };
  await run(player, controller.signal);
  assert.deepEqual(destinations, [
    { x: 100, z: 202, level: 0 },
    { x: 100, z: 200, level: 0 },
    { x: 100, z: 202, level: 0 },
  ]);
});

test('walk loop steps south when north would leave the starting 8x8 zone', async () => {
  const destinations = [];
  const controller = new AbortController();
  const player = {
    // z = 3222 is the sixth row of its zone, so z + 2 would be in the next zone.
    position: () => ({ status: 'known', tile: { x: 3221, z: 3222, level: 0 } }),
    walkTo: async (destination) => {
      destinations.push(destination);
      if (destinations.length === 2) controller.abort();
      return { status: 'completed', reason: 'arrival-observed', requestSent: true };
    },
  };
  await run(player, controller.signal);
  assert.deepEqual(destinations, [
    { x: 3221, z: 3220, level: 0 },
    { x: 3221, z: 3222, level: 0 },
  ]);
  for (const destination of destinations)
    assert.equal(Math.floor(destination.z / 8), Math.floor(3222 / 8), 'stays in the start zone');
});

test('walk loop does not send anything without a known start', async () => {
  let calls = 0;
  const controller = new AbortController();
  controller.abort();
  await run({ position: () => ({ status: 'unknown' }), walkTo: () => calls++ }, controller.signal);
  assert.equal(calls, 0);
});
