import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withLocalJourney } from '../../tools/headless-client/script-local-journey.mjs';

test('an action-free no-route result preserves the unsent refusal', async () => {
  let interactions = 0;
  const player = {
    position: () => ({ status: 'known', tile: { x: 1, z: 1, level: 0 } }),
    interact: async () => {
      interactions++;
      return { status: 'unknown', reason: 'no-route-in-scene', requestSent: false, evidence: [] };
    },
  };
  const session = {
    planLocalJourney: () => ({ kind: 'unavailable', reason: 'no-route-in-observed-scene' }),
  };
  const result = await withLocalJourney({ session, player }).player.interact(
    { kind: 'ground-item', tile: { x: 2, z: 1, level: 0 } },
    3,
    new AbortController().signal,
  );
  assert.equal(interactions, 1);
  assert.equal(result.reason, 'no-route-in-scene');
  assert.equal(result.requestSent, false);
});

test('an unavailable plan after an interrupted walk does not retry the interaction', async () => {
  const start = { x: 1, z: 1, level: 0 };
  const target = { x: 3, z: 1, level: 0 };
  let plans = 0;
  let interactions = 0;
  const player = {
    position: () => ({ status: 'known', tile: start }),
    interact: async () => {
      interactions++;
      return { status: 'unknown', reason: 'no-route-in-scene', requestSent: false, evidence: [] };
    },
    walkTo: async () => ({
      status: 'unknown',
      reason: 'observation-invalidated',
      requestSent: true,
    }),
  };
  const session = {
    planLocalJourney: () =>
      plans++ === 0
        ? { kind: 'walk', position: start, target }
        : { kind: 'unavailable', reason: 'no-route-in-observed-scene' },
  };
  const result = await withLocalJourney({ session, player }).player.interact(
    { tile: target },
    1,
    new AbortController().signal,
  );
  assert.equal(interactions, 1);
  assert.equal(result.reason, 'approach-unknown-no-route-in-observed-scene');
});
