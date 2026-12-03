import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalJourneyControl } from '../../tools/headless-client/local-journey-control.mjs';

const tile = (x) => ({ x, z: 1, level: 0 });

test('journey executes only supplied guarded actions and emits observed progress', async () => {
  let here = tile(1);
  const sent = [];
  const session = {
    planLocalJourney: (target) =>
      here.x === target.x
        ? { kind: 'arrived', position: here }
        : { kind: 'walk', position: here, target },
  };
  const player = {
    position: () => ({ status: 'known', tile: here }),
    walkTo: async (target) => {
      sent.push(target);
      here = target;
      return { status: 'completed', reason: 'arrival-observed', requestSent: true };
    },
  };
  const control = createLocalJourneyControl({ session, player });
  const journey = control.start(tile(2));
  assert.equal(control.busy(), true);
  assert.throws(() => control.start(tile(3)), /JOURNEY_ALREADY_ACTIVE/);
  assert.deepEqual(await journey.done, { status: 'completed', reason: 'arrival-observed' });
  assert.deepEqual(sent, [tile(2)]);
  assert.equal(journey.progress().result.status, 'completed');
  assert.equal(control.busy(), false);
});

test('cancellation cannot claim an in-flight uncertain walk stopped', async () => {
  let settle;
  let sent = 0;
  const session = {
    planLocalJourney: () => ({ kind: 'walk', position: tile(1), target: tile(2) }),
  };
  const player = {
    position: () => ({ status: 'known', tile: tile(1) }),
    walkTo: () => {
      sent++;
      return new Promise((resolve) => {
        settle = resolve;
      });
    },
  };
  const control = createLocalJourneyControl({ session, player });
  const journey = control.start(tile(2));
  journey.cancel();
  assert.equal(control.busy(), true);
  settle({ status: 'unknown', reason: 'deadline', requestSent: true });
  assert.deepEqual(await journey.done, { status: 'unknown', reason: 'deadline' });
  assert.equal(sent, 1);
  assert.equal(control.busy(), false);
});

test('invalid inputs and pre-cancelled sessions never dispatch', async () => {
  const abort = new AbortController();
  abort.abort();
  const control = createLocalJourneyControl({ session: {}, player: {}, signal: abort.signal });
  assert.throws(() => control.start({ x: -1, z: 1, level: 0 }), /INVALID_JOURNEY_DESTINATION/);
  assert.throws(() => control.start(tile(2), 0), /INVALID_JOURNEY_BUDGET/);
  assert.equal((await control.start(tile(2)).done).status, 'cancelled');
});
