import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withScriptHelpers } from '../../tools/headless-client/script-helpers.mjs';

/** Supplies the supported low-level methods without adding game mechanics. */
function fixture(overrides = {}) {
  return {
    inventory: () => ({ backpack: { status: 'known', slots: [] } }),
    messages: () => ({ status: 'known', missed: false, messages: [] }),
    dialogue: () => ({ status: 'known', page: null }),
    ...overrides,
  };
}

test('inventory helpers distinguish unknown or unnamed items from an observed absence', async () => {
  const signal = new AbortController().signal;
  const empty = withScriptHelpers(fixture(), signal).helpers;
  assert.equal(empty.inventory.find('Logs'), null);
  assert.equal(empty.inventory.count('Logs'), 0);
  for (const backpack of [
    { status: 'unknown', slots: [] },
    { status: 'known', slots: [{ slot: 0, item: 1, count: 1, name: null }] },
  ]) {
    const h = withScriptHelpers(fixture({ inventory: () => ({ backpack }) }), signal).helpers;
    const outcome = await h.run(async () => h.inventory.find('Logs'));
    assert.equal(outcome.status, 'warning');
    assert.match(outcome.message, /unavailable/);
  }
});

test('dialogue helper rejects ambiguous choices without issuing an action', async () => {
  let calls = 0;
  const player = fixture({
    dialogue: () => ({
      status: 'known',
      page: {
        page: 2,
        choices: [
          { number: 1, text: 'Make one' },
          { number: 2, text: 'Make one' },
        ],
      },
    }),
    chooseDialogue: async () => {
      calls++;
    },
  });
  const h = withScriptHelpers(player, new AbortController().signal).helpers;
  assert.match((await h.run(() => h.dialogue.select('Make one'))).message, /ambiguous/);
  assert.equal(calls, 0);
});

test('a sent but uncertain location action is never automatically retried', async () => {
  let calls = 0;
  const target = {
    id: 5,
    name: 'Tree',
    tile: { x: 1, z: 2, level: 0 },
    options: [{ number: 1, label: 'Chop down' }],
  };
  const player = fixture({
    nearbyLocations: () => ({ status: 'known', locations: [target] }),
    position: () => ({ status: 'known', tile: { x: 1, z: 1, level: 0 } }),
    interact: async () => {
      calls++;
      return { status: 'unknown', reason: 'evidence-lost', requestSent: true };
    },
  });
  const h = withScriptHelpers(player, new AbortController().signal).helpers;
  const result = await h.run(() =>
    h.world.interact('Tree', 'Chop down', { until: 'location-changed' }),
  );
  assert.match(result.message, /evidence-lost/);
  assert.equal(calls, 1);
});

test('waiting for a missing observed target does not invent a blocker and remains cancellable', async () => {
  const controller = new AbortController();
  const player = fixture({
    nearbyLocations: () => ({ status: 'known', locations: [] }),
    position: () => ({ status: 'known', tile: { x: 1, z: 1, level: 0 } }),
  });
  const h = withScriptHelpers(player, controller.signal).helpers;
  let done = false;
  const pending = h
    .run(() => h.world.interact('Tree', 'Chop down'))
    .then((result) => {
      done = true;
      return result;
    });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(done, false);
  controller.abort();
  assert.match((await pending).message, /Cancelled/);
});
