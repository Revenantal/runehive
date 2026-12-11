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

test('inventory names match exactly by default and search only when requested', () => {
  const backpack = {
    status: 'known',
    slots: [
      { slot: 0, item: 1, count: 3, name: 'Arrow shaft' },
      { slot: 1, item: 2, count: 5, name: 'Bronze arrow' },
    ],
  };
  const h = withScriptHelpers(
    fixture({ inventory: () => ({ backpack }) }),
    new AbortController().signal,
  ).helpers;
  assert.equal(h.inventory.count('arrow'), 0);
  assert.equal(h.inventory.count('arrow shaft'), 3);
  assert.equal(h.inventory.count('arrow', { contains: true }), 8);
  assert.equal(h.inventory.find('bronze', { contains: true }).item, 2);
});

test('dialogue substring search remains explicit and rejects ambiguous choices', async () => {
  let calls = 0;
  const player = fixture({
    dialogue: () => ({
      status: 'known',
      page: {
        page: 1,
        choices: [
          { number: 1, text: '15 Arrow shafts' },
          { number: 2, text: '30 Arrow shafts' },
        ],
      },
    }),
    chooseDialogue: async () => {
      calls++;
      return { status: 'completed' };
    },
  });
  const h = withScriptHelpers(player, new AbortController().signal).helpers;
  assert.match((await h.run(() => h.dialogue.select('Arrow shafts'))).message, /unavailable/);
  assert.match(
    (await h.run(() => h.dialogue.select('Arrow shafts', { contains: true }))).message,
    /ambiguous/,
  );
  assert.equal(calls, 0);
  await h.dialogue.select('15 arrow shafts');
  assert.equal(calls, 1);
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

test('shared interruption checks use the current page, not old message history', async () => {
  let continuePage = false;
  let continued = 0;
  const player = fixture({
    messages: () => {
      throw new Error('message history is not needed');
    },
    dialogue: () => ({ status: 'known', page: continuePage ? { canContinue: true } : null }),
    continueDialogue: async () => {
      continued++;
    },
  });
  const h = withScriptHelpers(player, new AbortController().signal).helpers;
  await h.wait.until(() => true);
  continuePage = true;
  assert.match((await h.run(() => h.wait.until(() => true))).message, /interruption needs review/);
  continuePage = false;
  await h.wait.until(() => true);
  assert.equal(continued, 0);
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

test('an unsent stale-target refusal is retried after a fresh look, a sent one is not', async () => {
  const target = {
    id: 5,
    name: 'Tree',
    tile: { x: 1, z: 2, level: 0 },
    options: [{ number: 1, label: 'Chop down' }],
  };
  const outcomes = [
    { status: 'unknown', reason: 'location-or-option-unavailable', requestSent: false },
    { status: 'unknown', reason: 'state-changed-before-request', requestSent: false },
    { status: 'completed', reason: 'outcome-observed', requestSent: true },
  ];
  let calls = 0;
  const player = fixture({
    nearbyLocations: () => ({ status: 'known', locations: [target] }),
    position: () => ({ status: 'known', tile: { x: 1, z: 1, level: 0 } }),
    interact: async () => outcomes[calls++],
  });
  const h = withScriptHelpers(player, new AbortController().signal).helpers;
  const result = await h.world.interact('Tree', 'Chop down', { until: 'location-changed' });
  assert.equal(result.status, 'completed');
  assert.equal(calls, 3);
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

test('running.enableAt turns running on once at the threshold and never turns it off', async () => {
  const signal = new AbortController().signal;
  const calls = [];
  const state = { mode: 'walk', percent: 30 };
  const player = fixture({
    runMode: () => ({ status: 'known', mode: state.mode }),
    runEnergy: () => ({ status: 'known', percent: state.percent }),
    setRunMode: async (mode) => {
      calls.push(mode);
      return { status: 'completed', reason: 'run-mode-observed', requestSent: true };
    },
  });
  const h = withScriptHelpers(player, signal).helpers;
  assert.equal((await h.running.enableAt(40)).reason, 'below-threshold');
  state.percent = 40;
  assert.equal((await h.running.enableAt(40)).status, 'completed');
  state.mode = 'run';
  state.percent = 3;
  assert.equal((await h.running.enableAt(40)).reason, 'already-running');
  assert.deepEqual(calls, ['run']);
});

test('running.enableAt skips unknown state and unsent refusals, but halts on an unsent-unknown request', async () => {
  const signal = new AbortController().signal;
  const base = {
    runMode: () => ({ status: 'known', mode: 'walk' }),
    runEnergy: () => ({ status: 'known', percent: 90 }),
  };
  const unknown = withScriptHelpers(
    fixture({
      ...base,
      runMode: () => ({ status: 'unknown', mode: null }),
      setRunMode: async () => assert.fail('must not send'),
    }),
    signal,
  ).helpers;
  assert.equal((await unknown.running.enableAt(50)).reason, 'run-state-unavailable');
  const refused = withScriptHelpers(
    fixture({
      ...base,
      setRunMode: async () => ({
        status: 'unknown',
        reason: 'movement-unresolved',
        requestSent: false,
      }),
    }),
    signal,
  ).helpers;
  assert.deepEqual(await refused.running.enableAt(50), {
    status: 'skipped',
    reason: 'movement-unresolved',
  });
  const sent = withScriptHelpers(
    fixture({
      ...base,
      setRunMode: async () => ({
        status: 'unknown',
        reason: 'no-response-observed',
        requestSent: true,
      }),
    }),
    signal,
  ).helpers;
  const halted = await sent.run(() => sent.running.enableAt(50));
  assert.equal(halted.status, 'warning');
  for (const bad of [0, 101, 1.5, '50'])
    assert.equal((await sent.run(() => sent.running.enableAt(bad))).status, 'warning');
});

/** A scripted dialogue source: each continue advances to the next page, then closes. */
function levelUpPlayer(pages, extra = {}) {
  const calls = [];
  let index = 0;
  const player = fixture({
    dialogue: () => ({ status: 'known', page: pages[index] ?? null }),
    continueDialogue: async (_signal, expected) => {
      calls.push(expected);
      index++;
      return { status: 'completed' };
    },
    ...extra,
  });
  return { player, calls };
}
const box = (interfaceId, page) => ({
  page,
  interfaceId,
  speaker: { kind: 'none' },
  choices: null,
  canContinue: true,
});

test('any skill level-up page and its unlock page are continued by the shared helper', async () => {
  const { player, calls } = levelUpPlayer([box(4416, 1), box(306, 2)]);
  const h = withScriptHelpers(player, new AbortController().signal).helpers;
  await h.wait.settle();
  assert.deepEqual(
    calls.map((call) => [call.interfaceId, call.messageAfter]),
    [
      [4416, 0],
      [306, 0],
    ],
  );
});

test('an unlock-style box with no level-up before it is left for review', async () => {
  const { player, calls } = levelUpPlayer([box(306, 1)]);
  const h = withScriptHelpers(player, new AbortController().signal).helpers;
  assert.match((await h.run(() => h.wait.settle())).message, /interruption needs review/);
  assert.deepEqual(calls, []);
});

test('a level change alone does not authorize a generic box, including after host continuation', async () => {
  for (const interfaceId of [306, 356, 359, 363, 368, 374]) {
    let reads = 0;
    const { player, calls } = levelUpPlayer([box(interfaceId, 1)], {
      levelChanges: (after = 0) => ({
        status: 'known',
        events: ++reads > 1 && after === 0 ? [{ seq: 1, skill: 8 }] : [],
      }),
    });
    const h = withScriptHelpers(player, new AbortController().signal).helpers;
    assert.match((await h.run(() => h.wait.settle())).message, /interruption needs review/);
    assert.deepEqual(calls, []);
  }
});

test('a page that opens a moment after its level change is waited for and continued', async () => {
  let reads = 0;
  let changedAt = 0;
  let pressed = false;
  const calls = [];
  const player = fixture({
    levelChanges: (after = 0) => {
      if (reads++ > 0 && changedAt === 0) changedAt = Date.now();
      return {
        status: 'known',
        missed: false,
        events:
          reads > 1 && after < 1
            ? [{ seq: 1, skill: 8, name: 'woodcutting', before: 9, after: 10, experience: 1 }]
            : [],
      };
    },
    dialogue: () => ({
      status: 'known',
      page: changedAt !== 0 && Date.now() >= changedAt + 400 && !pressed ? box(4272, 3) : null,
    }),
    continueDialogue: async (_signal, expected) => {
      calls.push(expected.interfaceId);
      pressed = true;
      return { status: 'completed' };
    },
  });
  const h = withScriptHelpers(player, new AbortController().signal).helpers;
  await h.wait.settle();
  assert.deepEqual(calls, [4272]);
});

test('a newly observed death stops the helper before it presses anything', async () => {
  const { player, calls } = levelUpPlayer([box(4272, 1)]);
  let died = false;
  player.messages = (after = 0) => ({
    status: 'known',
    missed: false,
    messages: died && after < 1 ? [{ seq: 1, text: 'Oh dear you are dead!' }] : [],
  });
  const h = withScriptHelpers(player, new AbortController().signal).helpers;
  died = true;
  assert.match((await h.run(() => h.wait.settle())).message, /Death observed/);
  assert.deepEqual(calls, []);
});

test('without message evidence a level-up page is never continued', async () => {
  const { player, calls } = levelUpPlayer([box(4272, 1)]);
  delete player.messages;
  const h = withScriptHelpers(player, new AbortController().signal).helpers;
  assert.match((await h.run(() => h.wait.settle())).message, /interruption needs review/);
  assert.deepEqual(calls, []);
});

test('wait.for is bounded, reports the result, and never waits forever', async () => {
  const h = withScriptHelpers(fixture(), new AbortController().signal).helpers;
  let polls = 0;
  assert.equal(await h.wait.for(() => ++polls >= 3, { tries: 5 }), true);
  assert.equal(await h.wait.for(() => false, { tries: 2 }), false);
});

test('the message cursor keeps pace with a bounded history, so a late level-up still works', async () => {
  let latest = 0;
  const retained = 100;
  const calls = [];
  let open = false;
  const player = fixture({
    messages: (after = 0) => {
      const first = Math.max(1, latest - retained + 1);
      return {
        status: 'known',
        missed: latest > 0 && after + 1 < first,
        messages: Array.from({ length: latest }, (_, i) => ({ seq: i + 1, text: 'You swing' }))
          .filter((message) => message.seq > after)
          .slice(-retained),
      };
    },
    dialogue: () => ({ status: 'known', page: open ? box(4272, 1) : null }),
    continueDialogue: async (_signal, expected) => {
      calls.push(expected.messageAfter);
      open = false;
      return { status: 'completed' };
    },
  });
  const h = withScriptHelpers(player, new AbortController().signal).helpers;
  // Three hundred messages arrive in small steps, each followed by an ordinary helper call.
  for (let step = 0; step < 60; step++) {
    latest += 5;
    await h.wait.settle();
  }
  open = true;
  latest += 2;
  await h.wait.settle();
  assert.deepEqual(calls, [302], 'it pressed with a fresh cursor and did not report lost evidence');
});

test('a death seen while no page is open still stops the helper', async () => {
  let died = false;
  const player = fixture({
    messages: (after = 0) => ({
      status: 'known',
      missed: false,
      messages: died && after < 1 ? [{ seq: 1, text: 'Oh dear you are dead!' }] : [],
    }),
  });
  const h = withScriptHelpers(player, new AbortController().signal).helpers;
  await h.wait.settle();
  died = true;
  assert.match((await h.run(() => h.wait.settle())).message, /Death observed/);
});

test('a chain of unlock pages is capped and then left for review', async () => {
  const pages = [box(4272, 1), ...Array.from({ length: 8 }, (_, i) => box(306, i + 2))];
  const { player, calls } = levelUpPlayer(pages);
  const h = withScriptHelpers(player, new AbortController().signal).helpers;
  assert.match((await h.run(() => h.wait.settle())).message, /Too many consecutive/);
  assert.equal(calls.length, 6);
});

test('a level-up id with a speaker or choices is never continued', async () => {
  for (const page of [
    { ...box(4272, 1), speaker: { kind: 'npc' } },
    { ...box(4272, 1), choices: [{ number: 1, text: 'Yes' }] },
  ]) {
    const { player, calls } = levelUpPlayer([page]);
    const h = withScriptHelpers(player, new AbortController().signal).helpers;
    assert.match((await h.run(() => h.wait.settle())).message, /interruption needs review/);
    assert.deepEqual(calls, []);
  }
});

test('wait.for refuses an unbounded or invalid number of tries', async () => {
  const h = withScriptHelpers(fixture(), new AbortController().signal).helpers;
  for (const tries of [Infinity, 0, -1, 1.5, '3'])
    assert.match((await h.run(() => h.wait.for(() => false, { tries }))).message, /whole number/);
});

test('cancellation during a level-up settle does not continue a later page', async () => {
  const controller = new AbortController();
  let reads = 0;
  let presses = 0;
  const player = fixture({
    levelChanges: (after) => ({
      status: 'known',
      events: ++reads > 1 && after === 0 ? [{ seq: 1 }] : [],
    }),
    dialogue: () => ({ status: 'known', page: controller.signal.aborted ? box(4272, 1) : null }),
    continueDialogue: async () => {
      presses++;
      return { status: 'completed' };
    },
  });
  const h = withScriptHelpers(player, controller.signal).helpers;
  const pending = h.run(() => h.wait.settle());
  controller.abort();
  assert.match((await pending).message, /Cancelled/);
  assert.equal(presses, 0);
});
