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
  assert.equal(await journey.player.cancelNavigation(), true);
  resolve({ status: 'unknown', reason: 'deadline', requestSent: true });
  assert.equal((await result).status, 'unknown');
  assert.equal(await journey.player.cancelNavigation(), false);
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

test('interact approaches an unreachable target through navigation, then retries once', async () => {
  const steps = [
    { kind: 'walk', position: tile(1), target: tile(3) },
    { kind: 'arrived', position: tile(3) },
  ];
  const calls = [];
  const player = {
    position: () => ({ status: 'known', tile: tile(1) }),
    walkTo: async () => ({ status: 'completed', reason: 'arrival-observed', requestSent: true }),
    interact: async () => {
      calls.push('interact');
      return calls.length === 1
        ? { status: 'unknown', reason: 'no-route-in-scene', requestSent: false, evidence: [] }
        : { status: 'completed', reason: 'outcome-observed', requestSent: true, evidence: [] };
    },
  };
  const journey = withLocalJourney({ session: { planLocalJourney: () => steps.shift() }, player });
  const outcome = await journey.player.interact(
    { id: 1, tile: tile(5) },
    1,
    new AbortController().signal,
  );
  assert.equal(outcome.status, 'completed');
  assert.equal(calls.length, 2);
});

test('no-approach policy returns the unsent refusal without planning or retrying', async () => {
  const calls = [];
  const player = {
    interact: async (_target, _option, _signal, policy) => {
      calls.push(policy);
      return { status: 'unknown', reason: 'no-route-in-scene', requestSent: false, evidence: [] };
    },
  };
  const session = { planLocalJourney: () => assert.fail('must not approach') };
  const outcome = await withLocalJourney({ session, player }).player.interact(
    { id: 1, tile: tile(5) },
    1,
    new AbortController().signal,
    { until: 'location-changed', approach: false },
  );
  assert.equal(outcome.reason, 'no-route-in-scene');
  assert.deepEqual(calls, [{ until: 'location-changed' }]);
});

test('ground-item approaches use interaction-side planning', async () => {
  const modes = [];
  let calls = 0;
  const player = {
    position: () => ({ status: 'known', tile: tile(1) }),
    interact: async () =>
      ++calls === 1
        ? { status: 'unknown', reason: 'no-route-in-scene', requestSent: false, evidence: [] }
        : { status: 'completed', reason: 'outcome-observed', requestSent: true, evidence: [] },
  };
  const session = {
    planLocalJourney: (_target, interaction) => {
      modes.push(interaction);
      return { kind: 'arrived', position: tile(1) };
    },
  };
  const outcome = await withLocalJourney({ session, player }).player.interact(
    { kind: 'ground-item', tile: tile(2) },
    3,
    new AbortController().signal,
  );
  assert.equal(outcome.status, 'completed');
  assert.deepEqual(modes, [true]);
});

test('interact passes a reachable target straight through and never retries a sent one', async () => {
  let calls = 0;
  const sent = {
    position: () => ({ status: 'known', tile: tile(1) }),
    interact: async () => {
      calls++;
      return {
        status: 'unknown',
        reason: 'deadline-or-cancellation',
        requestSent: true,
        evidence: [],
      };
    },
  };
  const outcome = await withLocalJourney({ session: {}, player: sent }).player.interact(
    { id: 1, tile: tile(5) },
    1,
    new AbortController().signal,
  );
  assert.equal(outcome.reason, 'deadline-or-cancellation');
  assert.equal(calls, 1);
});

test('an uncertain approach ends the interaction without sending it', async () => {
  let interacts = 0;
  const player = {
    position: () => ({ status: 'known', tile: tile(1) }),
    walkTo: async () => ({
      status: 'unknown',
      reason: 'deadline-or-cancellation',
      requestSent: true,
    }),
    interact: async () => {
      interacts++;
      return { status: 'unknown', reason: 'no-route-in-scene', requestSent: false, evidence: [] };
    },
  };
  const session = {
    planLocalJourney: () => ({ kind: 'walk', position: tile(1), target: tile(3) }),
  };
  const outcome = await withLocalJourney({ session, player }).player.interact(
    { id: 1, tile: tile(5) },
    1,
    new AbortController().signal,
  );
  assert.equal(outcome.requestSent, false);
  assert.match(outcome.reason, /^approach-unknown-/);
  assert.equal(interacts, 1);
});
