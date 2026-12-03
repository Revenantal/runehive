import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withLocalJourney } from '../../tools/headless-client/script-local-journey.mjs';

const tile = (x) => ({ x, z: 1, level: 0 });

test('journey blocks competing script actions and supports polling and cancellation', async () => {
  let resolve;
  const session = {
    planLocalJourney: () => ({ kind: 'walk', position: tile(1), target: tile(2) }),
  };
  const player = {
    position: () => ({ status: 'known', tile: tile(1) }),
    walkTo: () =>
      new Promise((finish) => {
        resolve = finish;
      }),
    say: async () => ({ status: 'sent' }),
  };
  const journey = withLocalJourney({ session, player });
  assert.deepEqual(journey.player.navigationProgress(), { status: 'unavailable' });
  assert.throws(() => journey.player.navigateTo(tile(2)), /INVALID_JOURNEY_SIGNAL/);
  const result = journey.player.navigateTo(tile(2), new AbortController().signal);
  assert.equal(journey.player.navigationProgress().status, 'available');
  assert.throws(() => journey.player.say('hello'), /JOURNEY_ALREADY_ACTIVE/);
  assert.equal(journey.player.cancelNavigation(), true);
  resolve({ status: 'unknown', reason: 'deadline', requestSent: true });
  assert.equal((await result).status, 'unknown');
  assert.equal(journey.player.cancelNavigation(), false);
  assert.equal((await journey.player.say('hello')).status, 'sent');
});

test('script cleanup cancels and waits for an orphaned journey', async () => {
  let finish;
  const session = {
    planLocalJourney: () => ({ kind: 'walk', position: tile(1), target: tile(2) }),
  };
  const player = {
    position: () => ({ status: 'known', tile: tile(1) }),
    walkTo: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  };
  const journey = withLocalJourney({ session, player });
  const result = journey.player.navigateTo(tile(2), new AbortController().signal);
  let stopped = false;
  const cleanup = journey.stop().then(() => {
    stopped = true;
  });
  await Promise.resolve();
  assert.equal(stopped, false);
  finish({ status: 'unknown', reason: 'action-outcome-unknown', requestSent: true });
  await cleanup;
  assert.equal(stopped, true);
  assert.equal((await result).status, 'unknown');
});
