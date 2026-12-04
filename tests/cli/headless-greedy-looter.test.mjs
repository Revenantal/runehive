import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from '../../tools/headless-client/scripts/items/greedy-looter.mjs';

const stack = (item, x) => ({
  kind: 'ground-item',
  item,
  count: 1,
  tile: { x, z: 5, level: 0 },
  distance: x,
  options: [{ number: 3, label: 'Take' }],
});

/** A fake player whose ground stacks are removed when taken, with scripted outcomes. */
function fake({ stacks, used = 0, outcomes = {} }) {
  const taken = [];
  const state = { slots: used };
  return {
    taken,
    player: {
      inventory: () => ({
        backpack: { status: 'known', slots: Array.from({ length: state.slots }, () => ({})) },
      }),
      nearbyObjects: () => ({
        status: 'known',
        sources: { locations: false, groundItems: true },
        objects: stacks.slice(),
      }),
      interact: async (target) => {
        taken.push(target.item);
        const outcome = outcomes[target.item] ?? {
          status: 'completed',
          reason: 'outcome-observed',
          requestSent: true,
        };
        if (outcome.status === 'completed') {
          stacks.splice(stacks.indexOf(target), 1);
          state.slots++;
        }
        return outcome;
      },
    },
  };
}

/** Runs the script for a short while, then stops it. */
async function runBriefly(player, ms = 150) {
  const controller = new AbortController();
  const done = run(player, controller.signal);
  await new Promise((resolve) => setTimeout(resolve, ms));
  controller.abort();
  await done;
}

test('takes every nearby stack, nearest first', async () => {
  const a = stack(1, 1);
  const b = stack(2, 2);
  const { player, taken } = fake({ stacks: [a, b] });
  await runBriefly(player);
  assert.deepEqual(taken, [1, 2]);
});

test('stops looting when the backpack is full', async () => {
  const { player, taken } = fake({ stacks: [stack(1, 1)], used: 28 });
  await runBriefly(player);
  assert.deepEqual(taken, []);
});

test('stops after the last free slot is used', async () => {
  const { player, taken } = fake({ stacks: [stack(1, 1), stack(2, 2), stack(3, 3)], used: 26 });
  await runBriefly(player);
  assert.deepEqual(taken, [1, 2]);
});

test('skips a stack refused before sending and continues with the next', async () => {
  const { player, taken } = fake({
    stacks: [stack(1, 1), stack(2, 2)],
    outcomes: { 1: { status: 'unknown', reason: 'no-route-in-scene', requestSent: false } },
  });
  await runBriefly(player);
  assert.deepEqual(taken, [1, 2]);
});

test('an unconfirmed outcome stops looting and never retries', async () => {
  const { player, taken } = fake({
    stacks: [stack(1, 1), stack(2, 2)],
    outcomes: { 1: { status: 'unknown', reason: 'deadline-or-cancellation', requestSent: true } },
  });
  await runBriefly(player);
  assert.deepEqual(taken, [1]);
});

test('an uncertain approach stops looting even when the item request was unsent', async () => {
  const { player, taken } = fake({
    stacks: [stack(1, 1), stack(2, 2)],
    outcomes: {
      1: {
        status: 'unknown',
        reason: 'approach-unknown-no-route-in-observed-scene',
        requestSent: false,
      },
    },
  });
  await runBriefly(player);
  assert.deepEqual(taken, [1]);
});

test('ignores stacks without a Take option and unknown views', async () => {
  const bare = { ...stack(1, 1), options: [] };
  const { player, taken } = fake({ stacks: [bare] });
  await runBriefly(player);
  assert.deepEqual(taken, []);
  player.nearbyObjects = () => ({ status: 'unknown' });
  await runBriefly(player);
  assert.deepEqual(taken, []);
});

test('a server refusal skips the stack and keeps looting the rest', async () => {
  const { player, taken } = fake({
    stacks: [stack(1, 1), stack(2, 2)],
    outcomes: { 1: { status: 'unknown', reason: 'cannot-reach-reported', requestSent: true } },
  });
  await runBriefly(player);
  assert.deepEqual(taken, [1, 2]);
});

test('a transient refusal is retried after a wait instead of skipping the stack', async () => {
  let refusals = 2;
  const { player, taken } = fake({ stacks: [stack(1, 1)] });
  const interact = player.interact;
  player.interact = async (target, option, signal) => {
    if (refusals-- > 0)
      return { status: 'unknown', reason: 'scene-or-position-unavailable', requestSent: false };
    return interact(target, option, signal);
  };
  await runBriefly(player, 2600);
  assert.deepEqual(taken, [1]);
});

test('leaves doors to the navigation engine: an unreachable stack is skipped, not worked around', async () => {
  const stacks = [stack(7, 9), stack(8, 4)];
  const { player, taken } = fake({
    stacks,
    outcomes: { 7: { status: 'unknown', reason: 'no-route-in-scene', requestSent: false } },
  });
  let locationLookups = 0;
  const original = player.nearbyObjects;
  player.nearbyObjects = (filter) => {
    if (filter?.kind === 'location') locationLookups++;
    return original(filter);
  };
  await runBriefly(player);
  assert.deepEqual(taken, [7, 8]);
  assert.equal(locationLookups, 0, 'the looter never looks for doors itself');
});
