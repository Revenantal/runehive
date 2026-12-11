import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run as script } from '../../tools/headless-client/scripts/skilling/fletch-and-bank.mjs';
import { withScriptHelpers } from '../../tools/headless-client/script-helpers.mjs';

function setup({
  depositOutcome = { status: 'completed', reason: 'slot-changed' },
  removesShafts = true,
  initialShafts = 1000,
  axe = true,
  logs: initialLogs = false,
  levelUp = false,
  notedKnife = false,
  treeOutcome = { status: 'unknown', reason: 'test-stop', requestSent: true },
} = {}) {
  const controller = new AbortController();
  let shafts = initialShafts;
  let logs = initialLogs;
  let choiceAt = Infinity;
  let pageOpen = levelUp;
  const calls = [];
  const booth = {
    id: 1,
    name: 'Bank booth',
    tile: { x: 1, z: 2, level: 0 },
    options: [{ number: 2, label: 'Use-quickly' }],
  };
  const tree = {
    id: 2,
    name: 'Tree',
    tile: { x: 2, z: 2, level: 0 },
    options: [{ number: 1, label: 'Chop down' }],
  };
  const player = {
    messages: () => ({ status: 'known', messages: [], missed: false }),
    inventory: () => ({
      backpack: {
        status: 'known',
        slots: [
          { slot: 0, item: 1, name: 'Knife', count: 1, noted: notedKnife },
          ...(axe ? [{ slot: 1, item: 2, name: 'Bronze axe', count: 1, noted: false }] : []),
          ...(shafts
            ? [{ slot: 2, item: 52, name: 'Arrow shaft', count: shafts, noted: false }]
            : []),
          ...(logs ? [{ slot: 3, item: 1511, name: 'Logs', count: 1, noted: false }] : []),
        ],
      },
      worn: { status: 'known', slots: [] },
    }),
    dialogue: () => ({
      status: 'known',
      page: pageOpen
        ? {
            page: 9,
            interfaceId: 4272,
            speaker: { kind: 'none' },
            choices: null,
            canContinue: true,
          }
        : Date.now() >= choiceAt
          ? { page: 3, choices: [{ number: 1, text: '\\n\\n15 Arrow Shafts' }] }
          : choiceAt !== Infinity
            ? { page: 3, choices: [] }
            : null,
    }),
    continueDialogue: async (_signal, expected) => {
      calls.push(['continue', expected]);
      pageOpen = false;
      return { status: 'completed' };
    },
    useInventoryOnInventory: async () => {
      calls.push(['use']);
      choiceAt = Date.now() + 50;
      return { status: 'completed' };
    },
    chooseDialogue: async (number, _signal, expected) => {
      calls.push(['choose', number, expected]);
      logs = false;
      shafts += 15;
      choiceAt = Infinity;
      return { status: 'completed' };
    },
    position: () => ({ status: 'known', tile: { x: 1, z: 1, level: 0 } }),
    nearbyLocations: () => ({ status: 'known', locations: [booth, tree] }),
    interact: async (target, option, _signal, policy) => {
      calls.push(['interact', target.name, option, policy]);
      if (target.name === 'Tree') return treeOutcome;
      return { status: 'completed' };
    },
    containers: () => ({
      status: 'known',
      containers: [
        {
          component: 5382,
          slots: [{ slot: 2, item: 52 }],
          options: [{ number: 4, label: 'Withdraw All' }],
        },
        {
          component: 2006,
          slots: [{ slot: 2, item: 52 }],
          options: [{ number: 4, label: 'Deposit All' }],
        },
      ],
    }),
    interactContainer: async (target) => {
      calls.push(['deposit', target]);
      if (removesShafts) shafts = 0;
      return depositOutcome;
    },
  };
  return { controller, player, calls };
}

test('banks only shafts, then attempts an ordinary tree action without explicit close', async () => {
  const { player, controller, calls } = setup();
  const result = await script(withScriptHelpers(player, controller.signal), controller.signal);
  assert.match(result.message, /test-stop/);
  assert.deepEqual(calls[0], [
    'interact',
    'Bank booth',
    2,
    { until: 'main-interface-changed', approach: false, guard: { messageAfter: 0 } },
  ]);
  assert.deepEqual(calls[1], ['deposit', { component: 2006, slot: 2, item: 52, option: 4 }]);
  assert.deepEqual(calls[2], [
    'interact',
    'Tree',
    1,
    {
      until: 'location-changed',
      continueLevelUp: 'woodcutting',
      approach: false,
      guard: { messageAfter: 0, item: { component: 3214, slot: 1, item: 2 } },
    },
  ]);
});

test('waits for a populated fletching choice, banks the result and resumes chopping', async () => {
  const { player, controller, calls } = setup({ initialShafts: 990, logs: true });
  const result = await script(withScriptHelpers(player, controller.signal), controller.signal);
  assert.match(result.message, /test-stop/);
  assert.deepEqual(calls[0], ['use']);
  assert.deepEqual(calls[1], [
    'choose',
    1,
    { page: 3, text: '\\n\\n15 Arrow Shafts', messageAfter: 0 },
  ]);
  assert.deepEqual(calls[2], [
    'interact',
    'Bank booth',
    2,
    { until: 'main-interface-changed', approach: false, guard: { messageAfter: 0 } },
  ]);
  assert.deepEqual(calls[3], ['deposit', { component: 2006, slot: 2, item: 52, option: 4 }]);
  assert.equal(calls[4][1], 'Tree');
});

test('continues the identified level-up page and resumes the existing task', async () => {
  const { player, controller, calls } = setup({ initialShafts: 990, logs: true, levelUp: true });
  const result = await script(withScriptHelpers(player, controller.signal), controller.signal);
  assert.match(result.message, /test-stop/);
  assert.deepEqual(calls[0], [
    'continue',
    { page: 9, interfaceId: 4272, speaker: 'none', choices: null, messageAfter: 0 },
  ]);
  assert.equal(calls.filter((call) => call[0] === 'choose').length, 1);
});

test('continues a level-up page and its unlock page, but not an unrelated box', async () => {
  const box = (id, page) => ({
    page,
    interfaceId: id,
    speaker: { kind: 'none' },
    choices: null,
    canContinue: true,
  });
  const { player, controller, calls } = setup({ initialShafts: 990, logs: true });
  const pages = [box(6231, 1), box(306, 2), null];
  let index = 0;
  player.dialogue = () => ({ status: 'known', page: pages[index] ?? null });
  player.continueDialogue = async (_signal, expected) => {
    calls.push(['continue', expected.interfaceId]);
    index++;
    return { status: 'completed' };
  };
  const result = await script(withScriptHelpers(player, controller.signal), controller.signal);
  // The scripted dialogue offers no fletching menu afterwards, so the loop stops there.
  assert.match(result.message, /Fletching choice was not observed/);
  assert.deepEqual(
    calls.filter((call) => call[0] === 'continue'),
    [
      ['continue', 6231],
      ['continue', 306],
    ],
  );
  const unrelated = setup({ initialShafts: 990, logs: true });
  unrelated.player.dialogue = () => ({ status: 'known', page: box(306, 1) });
  const stopped = await script(
    withScriptHelpers(unrelated.player, unrelated.controller.signal),
    unrelated.controller.signal,
  );
  assert.match(stopped.message, /interruption needs review/);
  assert.deepEqual(unrelated.calls, []);
});

test('waits for the level-up page that opens just after a fresh level change', async () => {
  const { player, controller, calls } = setup({ initialShafts: 990, logs: true });
  let reads = 0;
  let changedAt = 0;
  let pressed = false;
  // The first read is the baseline at start; later reads show a new Woodcutting level.
  player.levelChanges = (after = 0) => {
    if (reads++ > 0 && changedAt === 0) changedAt = Date.now();
    const events =
      reads > 1 && after < 1
        ? [{ seq: 1, skill: 8, name: 'woodcutting', before: 9, after: 10, experience: 1 }]
        : [];
    return { status: 'known', missed: false, events };
  };
  player.dialogue = () => ({
    status: 'known',
    page:
      changedAt !== 0 && Date.now() >= changedAt + 400 && !pressed
        ? {
            page: 9,
            interfaceId: 4272,
            speaker: { kind: 'none' },
            choices: null,
            canContinue: true,
          }
        : null,
  });
  player.continueDialogue = async (_signal, expected) => {
    calls.push(['continue', expected.interfaceId]);
    pressed = true;
    return { status: 'completed' };
  };
  await script(withScriptHelpers(player, controller.signal), controller.signal);
  assert.deepEqual(calls[0], ['continue', 4272], 'the page was pressed before any other action');
});

test('refuses a retained death or incomplete message history at startup', async () => {
  for (const messageView of [
    { status: 'known', missed: true, messages: [] },
    { status: 'known', missed: false, messages: [{ seq: 1, text: 'Oh dear you are dead!' }] },
  ]) {
    const { player, controller, calls } = setup({ initialShafts: 0 });
    player.messages = () => messageView;
    const result = await script(withScriptHelpers(player, controller.signal), controller.signal);
    assert.match(result.message, /message evidence unavailable|Death observed/);
    assert.deepEqual(calls, []);
  }
});

test('stops if death occurs during a guarded level-up continuation', async () => {
  const { player, controller, calls } = setup({ initialShafts: 990, logs: true, levelUp: true });
  let died = false;
  player.messages = (after) => ({
    status: 'known',
    missed: false,
    messages: died && after < 1 ? [{ seq: 1, text: 'Oh dear you are dead!' }] : [],
  });
  player.continueDialogue = async () => {
    calls.push(['continue']);
    died = true;
    return { status: 'completed' };
  };
  const result = await script(withScriptHelpers(player, controller.signal), controller.signal);
  assert.match(result.message, /Death observed/);
  assert.deepEqual(calls, [['continue']]);
});

test('does not use a noted knife as a tool', async () => {
  const { player, controller, calls } = setup({ initialShafts: 0, logs: true, notedKnife: true });
  const result = await script(withScriptHelpers(player, controller.signal), controller.signal);
  assert.match(result.message, /knife is required/);
  assert.deepEqual(calls, []);
});

test('stops on death while searching for a tree, before sending an action', async () => {
  const { player, controller, calls } = setup({ initialShafts: 0 });
  let died = false;
  player.messages = (after) => ({
    status: 'known',
    missed: false,
    messages: died && after < 1 ? [{ seq: 1, text: 'Oh dear you are dead!' }] : [],
  });
  player.nearbyLocations = () => ({ status: 'known', locations: [] });
  const running = script(withScriptHelpers(player, controller.signal), controller.signal);
  setTimeout(() => {
    died = true;
  }, 20);
  const result = await running;
  assert.match(result.message, /Death observed/);
  assert.deepEqual(calls, []);
});

test('does not overlap a pending tree request with a newly opened level-up', async () => {
  const { player, controller, calls } = setup({ initialShafts: 0 });
  let levelUpOpen = false;
  player.dialogue = () => ({
    status: 'known',
    page: levelUpOpen
      ? { page: 9, interfaceId: 4272, speaker: { kind: 'none' }, choices: null, canContinue: true }
      : null,
  });
  player.interact = async (_target, _option, signal) => {
    calls.push(['tree-sent']);
    levelUpOpen = true;
    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    return { status: 'unknown', reason: 'cancelled', requestSent: true };
  };
  const running = script(withScriptHelpers(player, controller.signal), controller.signal);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(calls, [['tree-sent']]);
  controller.abort();
  const result = await running;
  assert.match(result.message, /cancelled/);
  assert.deepEqual(calls, [['tree-sent']]);
});

test('stops rather than continuing after an uncertain deposit', async () => {
  const { player, controller, calls } = setup({
    depositOutcome: { status: 'unknown', reason: 'no-response-observed', requestSent: true },
    removesShafts: false,
  });
  const result = await script(withScriptHelpers(player, controller.signal), controller.signal);
  assert.match(result.message, /Shaft deposit: no-response-observed/);
  assert.equal(calls.length, 2);
});

test('refuses to begin a chop without an observed axe', async () => {
  const { player, controller, calls } = setup({ initialShafts: 0, axe: false });
  const result = await script(withScriptHelpers(player, controller.signal), controller.signal);
  assert.match(result.message, /axe is required/);
  assert.equal(calls.length, 0);
});

test('stops when a changed tree produces no observed log', async () => {
  const { player, controller, calls } = setup({
    initialShafts: 0,
    treeOutcome: { status: 'completed' },
  });
  const result = await script(withScriptHelpers(player, controller.signal), controller.signal);
  assert.match(result.message, /Tree changed but no log was observed/);
  assert.equal(calls.length, 1);
});

test('requires observed backpack evidence that the deposit removed the shafts', async () => {
  const { player, controller, calls } = setup({ removesShafts: false });
  const result = await script(withScriptHelpers(player, controller.signal), controller.signal);
  assert.match(result.message, /deposit was not verified/);
  assert.equal(calls.length, 2);
});
