import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeInterfaceComponents } from '../src/interface/components.ts';
import { HostDialogue } from '../src/session/host-dialogue.ts';
import { SessionObservations } from '../src/session/observations.ts';
import { InterfaceTracker } from '../src/state/interfaces.ts';
import { archive, itemGrid, positionedLayer } from './interface-fixture.mjs';

const packet = (name, bytes) => ({ name, payload: Uint8Array.from(bytes) });

function setup(clientCode = 0, messages, countPrompt, withdrawLabel = 'Withdraw-X') {
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(1, [{ id: 2, x: 0, y: 0 }], 100, 70, 0),
        positionedLayer(2, [{ id: 3, x: 5, y: 5 }], 100, 70, 212),
        itemGrid(3, { width: 2, height: 6, clientCode, withdrawLabel }),
      ),
    ),
  );
  tracker.apply(packet('IF_SETTAB', [0, 1, 0]));
  tracker.apply(packet('IF_OPENMAIN', [0, 1]));
  const slots = [
    { slot: 0, item: 100, count: 7 },
    { slot: 3, item: 101, count: 2 },
    { slot: 9, item: 102, count: 1 },
  ];
  const state = { slots, prompt: 0 };
  const sent = [];
  let onSend = () => {};
  const actions = new HostDialogue(
    {
      container: (component) =>
        component === 3
          ? { status: 'known', slots: state.slots }
          : { status: 'unknown', slots: [] },
      messages,
      countPrompt:
        countPrompt ??
        (() => ({
          sequence: state.prompt,
          open: state.promptOpen ?? true,
          fresh: state.promptFresh ?? true,
        })),
      npcs: () => ({ status: 'known', npcs: [] }),
      hasUnresolvedMovement: () => false,
      send: async (build) => {
        sent.push([...build({ nextInt: 0 })]);
        onSend();
      },
    },
    tracker,
  );
  return { actions, sent, state, tracker, whenSent: (fn) => (onSend = fn) };
}
const forever = () => new AbortController().signal;
const soon = () => AbortSignal.timeout(300);

test('containers report only occupied slots a player could click, with their scroll state', () => {
  const { actions } = setup();
  let view = actions.containers();
  assert.equal(view.status, 'known');
  assert.equal(view.interfaceId, 1);
  assert.deepEqual(view.containers[0].slots, [{ slot: 0, item: 100, count: 7 }]);
  assert.deepEqual(view.containers[0].scroll, { offset: 0, limit: 142 });
  assert.equal(actions.scrollContainer(3, 40), 40);
  view = actions.containers();
  assert.deepEqual(view.containers[0].slots, [{ slot: 3, item: 101, count: 2 }]);
  assert.equal(actions.scrollContainer(99, 5), null);
});

test('an option on a scrolled-away slot is refused before sending', async () => {
  const { actions, sent } = setup();
  const target = { component: 3, slot: 9, item: 102, option: 1 };
  assert.equal((await actions.interactContainer(target, forever())).reason, 'slot-unavailable');
  assert.deepEqual(sent, []);
});

test('a visible slot sends the grid option and completes on the observed slot change', async () => {
  const { actions, sent, state, whenSent } = setup();
  whenSent(() =>
    setTimeout(() => {
      state.slots = [{ slot: 0, item: 100, count: 6 }];
    }, 30),
  );
  const result = await actions.interactContainer(
    { component: 3, slot: 0, item: 100, option: 1 },
    forever(),
  );
  assert.deepEqual(
    [result.status, result.reason, result.requestSent],
    ['completed', 'slot-changed', true],
  );
  assert.deepEqual(sent, [[74, 0, 100, 0, 0, 0, 3]]);
});

test('guarded container action refuses death observed after the snapshot', async () => {
  const messages = (after) => ({
    status: 'known',
    missed: false,
    messages: after < 1 ? [{ seq: 1, text: 'Oh dear you are dead!' }] : [],
  });
  const { actions, sent } = setup(0, messages);
  const result = await actions.interactContainer(
    { component: 3, slot: 0, item: 100, option: 1 },
    forever(),
    { messageAfter: 0 },
  );
  assert.equal(result.reason, 'guard-death-observed');
  assert.equal(result.requestSent, false);
  assert.deepEqual(sent, []);
});

test('death and slot change during guarded deposit remain unknown and gated', async () => {
  let died = false;
  const messages = (after) => ({
    status: 'known',
    missed: false,
    messages: died && after < 1 ? [{ seq: 1, text: 'Oh dear you are dead!' }] : [],
  });
  const { actions, state, whenSent } = setup(0, messages);
  whenSent(() => {
    died = true;
    state.slots = [];
  });
  const result = await actions.interactContainer(
    { component: 3, slot: 0, item: 100, option: 1 },
    forever(),
    { messageAfter: 0 },
  );
  assert.deepEqual(
    [result.status, result.reason, result.requestSent],
    ['unknown', 'death-observed', true],
  );
  assert.equal(actions.mainActionUnresolved, true);
});

test('bank-mode grid actions require a currently visible slot', async () => {
  const { actions, sent, state, tracker, whenSent } = setup(206);
  whenSent(() => {
    state.slots = [{ slot: 0, item: 100, count: 6 }];
  });
  const target = { component: 3, slot: 0, item: 100, option: 1 };
  const result = await actions.interactContainer(target, forever());
  assert.deepEqual([result.status, result.reason], ['completed', 'slot-changed']);
  assert.deepEqual(sent, [[74, 0, 100, 0, 0, 0, 3]]);
  tracker.apply(packet('IF_SETHIDE', [0, 3, 1]));
  const hidden = await actions.interactContainer(target, forever());
  assert.deepEqual([hidden.reason, hidden.requestSent], ['slot-unavailable', false]);
  assert.equal(sent.length, 1);
});

test('unoffered options, wrong items and unknown components are refused, and silence blocks follow-on', async () => {
  const { actions, sent } = setup();
  for (const [target, reason] of [
    [{ component: 3, slot: 0, item: 100, option: 2 }, 'option-unavailable'],
    [{ component: 3, slot: 0, item: 999, option: 1 }, 'slot-unavailable'],
    [{ component: 9, slot: 0, item: 100, option: 1 }, 'slot-unavailable'],
    [{ component: 3, slot: 0.5, item: 100, option: 1 }, 'invalid-target'],
  ])
    assert.equal((await actions.interactContainer(target, forever())).reason, reason);
  assert.deepEqual(sent, []);
  const first = await actions.interactContainer(
    { component: 3, slot: 0, item: 100, option: 1 },
    soon(),
  );
  assert.deepEqual([first.status, first.requestSent], ['unknown', true]);
  const second = await actions.interactContainer(
    { component: 3, slot: 0, item: 100, option: 1 },
    forever(),
  );
  assert.equal(second.reason, 'action-unresolved');
  assert.equal(sent.length, 1);
});

test('populated bank-mode grid exposes lower occupied rows only after scrolling', () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(1, [{ id: 2, x: 0, y: 0 }], 500, 300, 0),
        positionedLayer(2, [{ id: 3, x: 0, y: 3 }], 400, 229, 1145),
        itemGrid(3, { width: 8, height: 30, clientCode: 206 }),
      ),
    ),
  );
  tracker.apply(packet('IF_SETTAB', [0, 1, 0]));
  tracker.apply(packet('IF_OPENMAIN', [0, 1]));
  const slots = Array.from({ length: 49 }, (_, slot) => ({ slot, item: 1000 + slot, count: 1 }));
  const actions = new HostDialogue(
    {
      container: () => ({ status: 'known', slots }),
      npcs: () => ({ status: 'known', npcs: [] }),
      hasUnresolvedMovement: () => false,
      send: async () => {},
    },
    tracker,
  );
  const first = actions.containers().containers[0];
  assert.ok(first.slots.some((slot) => slot.slot === 0));
  assert.ok(!first.slots.some((slot) => slot.slot === 48));
  assert.equal(actions.scrollContainer(3, 38), 38);
  const scrolled = actions.containers().containers[0];
  assert.ok(scrolled.slots.some((slot) => slot.slot === 48));
  assert.ok(!scrolled.slots.some((slot) => slot.slot === 0));
  assert.equal(actions.scrollContainer(3, 0), 0);
  assert.deepEqual(actions.containers().containers[0].slots, first.slots);
});

test('a bank-style side grid is observed in its own panel and hidden by server state', async () => {
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(1, [{ id: 3, x: 5, y: 5 }], 100, 70, 0),
        itemGrid(3, { width: 2, height: 1, clientCode: 206 }),
        positionedLayer(10, [{ id: 11, x: 0, y: 0 }], 100, 100, 0),
        itemGrid(11, { width: 2, height: 2 }),
      ),
    ),
  );
  tracker.apply(packet('IF_SETTAB', [0, 1, 0]));
  tracker.apply(packet('IF_OPENMAIN_SIDE', [0, 1, 0, 10]));
  const inventories = new Map([
    [3, [{ slot: 0, item: 100, count: 5 }]],
    [
      11,
      [
        { slot: 0, item: 200, count: 1 },
        { slot: 3, item: 201, count: 4 },
      ],
    ],
  ]);
  const sent = [];
  const actions = new HostDialogue(
    {
      container: (component) => ({ status: 'known', slots: inventories.get(component) ?? [] }),
      npcs: () => ({ status: 'known', npcs: [] }),
      hasUnresolvedMovement: () => false,
      send: async (build) => {
        sent.push([...build({ nextInt: 0 })]);
      },
    },
    tracker,
  );
  const view = actions.containers();
  assert.equal(view.interfaceId, 1);
  assert.deepEqual(
    view.containers.map((container) => [container.component, container.slots.map((s) => s.slot)]),
    [
      [3, [0]],
      [11, [0, 3]],
    ],
  );
  const result = await actions.interactContainer(
    { component: 11, slot: 0, item: 200, option: 1 },
    AbortSignal.timeout(100),
  );
  assert.equal(result.requestSent, true);
  assert.deepEqual(sent[0], [74, 0, 200, 0, 0, 0, 11]);
  tracker.apply(packet('IF_SETHIDE', [0, 11, 1]));
  assert.equal(
    actions.containers().containers.some((c) => c.component === 11),
    false,
  );
  tracker.apply(packet('IF_OPENMAIN', [0, 1]));
  assert.equal(tracker.visibleGrids().has(11), false);
});

test('withdrawX sends one option then one count after a fresh prompt and observes a slot change', async () => {
  const { actions, sent, state, whenSent } = setup();
  state.prompt = 3;
  whenSent(() => {
    if (sent.length === 1) state.prompt++;
    else state.slots = [{ slot: 0, item: 100, count: 4 }];
  });
  const result = await actions.withdrawX(
    { component: 3, slot: 0, item: 100, option: 3 },
    3,
    forever(),
  );
  assert.deepEqual(
    [result.status, result.reason, result.requestSent],
    ['completed', 'slot-changed', true],
  );
  assert.deepEqual(sent, [
    [239, 0, 100, 0, 0, 0, 3],
    [102, 0, 0, 0, 3],
  ]);
  assert.equal(actions.mainActionUnresolved, false);
});

test('withdrawX accepts the observed revision-274 Withdraw X label', async () => {
  const { actions, sent, state, whenSent } = setup(0, undefined, undefined, 'Withdraw X');
  whenSent(() => {
    if (sent.length === 1) state.prompt++;
    else state.slots = [{ slot: 0, item: 100, count: 4 }];
  });
  const result = await actions.withdrawX(
    { component: 3, slot: 0, item: 100, option: 3 },
    3,
    forever(),
  );
  assert.equal(result.status, 'completed');
  assert.equal(sent.length, 2);
});

test('withdrawX refuses invalid count and non-X option without sending', async () => {
  const { actions, sent } = setup();
  const target = { component: 3, slot: 0, item: 100, option: 3 };
  for (const count of [undefined, 0, -1, 1.5, 2147483648])
    assert.equal((await actions.withdrawX(target, count, forever())).reason, 'invalid-count');
  assert.equal(
    (await actions.withdrawX({ ...target, option: 1 }, 2, forever())).reason,
    'option-unavailable',
  );
  assert.deepEqual(sent, []);
});

test('withdrawX missing or competing prompt and human input leave one unresolved action', async () => {
  for (const scenario of ['missing', 'multiple', 'human', 'context']) {
    const { actions, sent, state, whenSent } = setup();
    whenSent(() => {
      if (scenario === 'multiple') state.prompt += 2;
      if (scenario === 'human') {
        state.prompt++;
        actions.noteHumanInput();
      }
      if (scenario === 'context') {
        state.prompt++;
        state.slots = [];
      }
    });
    const result = await actions.withdrawX(
      { component: 3, slot: 0, item: 100, option: 3 },
      2,
      AbortSignal.timeout(120),
    );
    assert.equal(result.status, 'unknown', scenario);
    assert.equal(result.requestSent, true);
    assert.equal(sent.length, 1);
    assert.equal(actions.mainActionUnresolved, true);
    assert.equal(
      (await actions.interactContainer({ component: 3, slot: 0, item: 100, option: 1 }, forever()))
        .reason,
      'action-unresolved',
    );
  }
});

test('withdrawX count send failure stays unresolved and is never retried', async () => {
  const { actions, sent, state, whenSent } = setup();
  whenSent(() => {
    if (sent.length === 1) state.prompt++;
    else throw new Error('write failed');
  });
  const result = await actions.withdrawX(
    { component: 3, slot: 0, item: 100, option: 3 },
    2,
    forever(),
  );
  assert.deepEqual(
    [result.status, result.reason, result.requestSent],
    ['unknown', 'send-failed', true],
  );
  assert.equal(sent.length, 2);
  assert.equal(actions.mainActionUnresolved, true);
});

test('withdrawX after count with no result remains unknown and gated', async () => {
  const { actions, sent, state, whenSent } = setup();
  whenSent(() => {
    if (sent.length === 1) state.prompt++;
  });
  const result = await actions.withdrawX(
    { component: 3, slot: 0, item: 100, option: 3 },
    2,
    AbortSignal.timeout(120),
  );
  assert.equal(result.status, 'unknown');
  assert.equal(result.requestSent, true);
  assert.equal(sent.length, 2);
  assert.equal(actions.mainActionUnresolved, true);
});

test('withdrawX does not send a count for a closed or unsettled fresh prompt', async () => {
  for (const scenario of ['closed', 'partial']) {
    const { actions, sent, state, whenSent } = setup();
    whenSent(() => {
      state.prompt++;
      if (scenario === 'closed') state.promptOpen = false;
      else state.promptFresh = false;
    });
    const result = await actions.withdrawX(
      { component: 3, slot: 0, item: 100, option: 3 },
      2,
      AbortSignal.timeout(120),
    );
    assert.equal(result.status, 'unknown');
    assert.equal(result.requestSent, true);
    assert.equal(sent.length, 1);
    assert.equal(actions.mainActionUnresolved, true);
  }
});

test('withdrawX does not send a count after prompt and same-ID main reopen in one chunk', async () => {
  const observations = new SessionObservations({ nextInt: 0 });
  const { actions, sent, tracker, whenSent } = setup(0, undefined, () =>
    observations.countPrompt(),
  );
  whenSent(() => {
    observations.receive(Uint8Array.from([210, 211, 0, 1]));
    tracker.apply(packet('IF_OPENMAIN', [0, 1]));
  });
  const result = await actions.withdrawX(
    { component: 3, slot: 0, item: 100, option: 3 },
    2,
    forever(),
  );
  assert.deepEqual(
    [result.status, result.reason, result.requestSent],
    ['unknown', 'prompt-closed', true],
  );
  assert.equal(sent.length, 1);
  assert.equal(actions.mainActionUnresolved, true);
});
