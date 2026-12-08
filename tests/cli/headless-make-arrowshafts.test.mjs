import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run as runScript } from '../../tools/headless-client/scripts/skilling/makeArrowshafts.mjs';
import { withScriptHelpers } from '../../tools/headless-client/script-helpers.mjs';

const run = (player, signal) => runScript(withScriptHelpers(player, signal), signal);

const item = (slot, name, count = 1) => ({ slot, item: slot + 1, name, count });
const known = (slots) => ({ backpack: { status: 'known', slots } });

test('fletches observed logs and finishes only after observed shaft and log changes', async () => {
  let made = false;
  const calls = [];
  const player = {
    messages: () => ({ status: 'known', missed: false, messages: [] }),
    inventory: () =>
      known(
        made
          ? [item(1, 'Knife'), item(2, 'Arrow shaft', 105)]
          : [item(1, 'Knife'), item(2, 'Logs'), item(3, 'Arrow shaft', 90)],
      ),
    useInventoryOnInventory: async (...args) => {
      calls.push(['use', ...args]);
      return { status: 'completed' };
    },
    dialogue: () => ({
      status: 'known',
      page: { page: 1, choices: [{ number: 2, text: '15 Arrow Shafts' }] },
    }),
    chooseDialogue: async (number) => {
      calls.push(['choose', number]);
      made = true;
      return { status: 'completed' };
    },
  };
  const result = await run(player, new AbortController().signal);
  assert.equal(result.status, 'success');
  assert.match(result.message, /105 arrow shafts/);
  assert.equal(calls[1][1], 2);
});

test('reports an unavailable item-on-item action through the shared helper', async () => {
  const player = {
    inventory: () => known([item(1, 'Knife'), item(2, 'Logs')]),
    dialogue: () => ({ status: 'known', page: null }),
  };

  const result = await run(player, new AbortController().signal);
  assert.equal(result.status, 'warning');
  assert.match(result.message, /Item-on-item action is unavailable/);
});

test('waits for observed location change and stops after uncertain sent tree action', async () => {
  const tree = {
    id: 5,
    name: 'Tree',
    tile: { x: 1, z: 2, level: 0 },
    options: [{ number: 1, label: 'Chop down' }],
  };
  let policy;
  const player = {
    messages: () => ({ status: 'known', missed: false, messages: [] }),
    useInventoryOnInventory: async () => ({ status: 'unknown' }),
    dialogue: () => ({ status: 'known', page: null }),
    position: () => ({ status: 'known', tile: { x: 1, z: 1, level: 0 } }),
    inventory: () => known([item(1, 'Knife'), item(2, 'Bronze axe')]),
    nearbyLocations: () => ({ status: 'known', locations: [tree] }),
    interact: async (_tree, _option, _signal, value) => {
      policy = value;
      return { status: 'unknown', reason: 'evidence-lost', requestSent: true };
    },
  };
  const result = await run(player, new AbortController().signal);
  assert.deepEqual(policy, { until: 'location-changed' });
  assert.match(result.message, /evidence-lost/);
});

test('waits for delayed log evidence after a tree changes before acting again', async () => {
  let hasLog = false;
  let made = false;
  let treeCalls = 0;
  const tree = {
    id: 5,
    name: 'Tree',
    tile: { x: 1, z: 2, level: 0 },
    options: [{ number: 1, label: 'Chop down' }],
  };
  const player = {
    messages: () => ({ status: 'known', missed: false, messages: [] }),
    position: () => ({ status: 'known', tile: { x: 1, z: 1, level: 0 } }),
    nearbyLocations: () => ({ status: 'known', locations: [tree] }),
    inventory: () =>
      known(
        made
          ? [item(1, 'Knife'), item(3, 'Arrow shaft', 105)]
          : [item(1, 'Knife'), item(3, 'Arrow shaft', 90), ...(hasLog ? [item(2, 'Logs')] : [])],
      ),
    dialogue: () => ({
      status: 'known',
      page: { page: 1, choices: [{ number: 1, text: '15 Arrow Shafts' }] },
    }),
    interact: async () => {
      treeCalls++;
      setTimeout(() => {
        hasLog = true;
      }, 20);
      return { status: 'completed' };
    },
    useInventoryOnInventory: async () => ({ status: 'completed' }),
    chooseDialogue: async () => {
      made = true;
      return { status: 'completed' };
    },
  };
  const result = await run(player, new AbortController().signal);
  assert.equal(result.status, 'success');
  assert.equal(treeCalls, 1);
});

test('stops for a possible interruption without dismissing or replaying the choice', async () => {
  let levelUp = false;
  let continued = false;
  let made = false;
  let choices = 0;
  const player = {
    messages: () => ({
      status: 'known',
      missed: false,
      messages: levelUp
        ? [{ seq: 1, text: 'Congratulations, you just advanced a woodcutting level.' }]
        : [],
    }),
    inventory: () =>
      known(
        made
          ? [item(1, 'Knife'), item(2, 'Arrow shaft', 105)]
          : [item(1, 'Knife'), item(2, 'Logs'), item(3, 'Arrow shaft', 90)],
      ),
    useInventoryOnInventory: async () => ({ status: 'completed' }),
    dialogue: () =>
      levelUp && !continued
        ? { status: 'known', page: { canContinue: true, choices: null } }
        : { status: 'known', page: { page: 1, choices: [{ number: 1, text: '15 Arrow Shafts' }] } },
    chooseDialogue: async () => {
      choices++;
      levelUp = true;
      return { status: 'completed', reason: 'dialogue-advanced' };
    },
    continueDialogue: async () => {
      continued = true;
      setTimeout(() => {
        made = true;
      }, 10);
      return { status: 'completed' };
    },
  };
  const result = await run(player, new AbortController().signal);
  assert.equal(result.status, 'warning');
  assert.match(result.message, /interruption needs review/);
  assert.equal(continued, false);
  assert.equal(choices, 1);
});

test('waits for an observed tree rather than declaring absence a blocker', async () => {
  const controller = new AbortController();
  let calls = 0;
  const player = {
    useInventoryOnInventory: async () => ({ status: 'unknown' }),
    messages: () => ({ status: 'known', missed: false, messages: [] }),
    dialogue: () => ({ status: 'known', page: null }),
    inventory: () => known([item(1, 'Knife'), item(2, 'Bronze axe')]),
    position: () => ({ status: 'known', tile: { x: 1, z: 1, level: 0 } }),
    nearbyLocations: () => {
      calls++;
      return { status: 'known', locations: [] };
    },
  };
  const running = run(player, controller.signal);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.ok(calls >= 2);
  controller.abort();
  assert.match((await running).message, /Cancelled/);
});
