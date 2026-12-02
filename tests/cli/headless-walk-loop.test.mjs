import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../../tools/headless-client/scripts/navigation/walk-loop.mjs';

test('walks two north then two south from the latest observed position', async () => {
  const destinations = [];
  const controller = new AbortController();
  let tile = { x: 3221, z: 3222, level: 0 };
  const player = {
    position: () => ({ status: 'known', tile }),
    walkTo: async (destination) => {
      destinations.push(destination);
      if (destinations.length === 1) tile = { ...destination, x: 3222 };
      else controller.abort();
      return { status: 'completed', reason: 'arrival-observed', requestSent: true };
    },
  };
  await assert.rejects(run(player, controller.signal), { name: 'AbortError' });
  assert.deepEqual(destinations, [
    { x: 3221, z: 3224, level: 0 },
    { x: 3222, z: 3222, level: 0 },
  ]);
});
