import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeInterfaceComponents } from '../src/interface/components.ts';
import { HostDialogue } from '../src/session/host-dialogue.ts';
import { InterfaceTracker } from '../src/state/interfaces.ts';
import { archive, label, layer } from './interface-fixture.mjs';

const packet = (name, bytes) => ({ name, payload: Uint8Array.from(bytes) });
const open = (id) => packet('IF_OPENCHAT', [id >> 8, id & 255]);
const say = (id, value) =>
  packet('IF_SETTEXT', [id >> 8, id & 255, ...Buffer.from(`${value}\n`, 'latin1')]);

function setup({ unresolved = false, npcs, npcOptions = () => [1, 2], inventory, messages } = {}) {
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        layer(100, [101, 104]),
        label(101),
        label(104, 6),
        layer(200, [201, 202, 203]),
        label(201),
        label(202, 1),
        label(203, 1),
      ),
    ),
  );
  tracker.apply(packet('IF_SETTAB', [0, 1, 0]));
  const sent = [];
  let onSend = () => {};
  const view = npcs ?? { status: 'known', npcs: [{ index: 9, type: 5, tile: null }] };
  const actions = new HostDialogue(
    {
      npcs: () => view,
      npcOptions,
      inventory:
        inventory ?? (() => ({ status: 'known', slots: [{ slot: 4, item: 10, count: 1 }] })),
      messages,
      inventoryOptions: (item) => (item === 10 ? [1] : null),
      hasUnresolvedMovement: () => unresolved,
      send: async (build) => {
        sent.push([...build({ nextInt: 0 })]);
        onSend();
      },
    },
    tracker,
  );
  return { tracker, actions, sent, whenSent: (fn) => (onSend = fn) };
}
const forever = () => new AbortController().signal;
const soon = () => AbortSignal.timeout(300);

test('composite continues only a recognized fresh woodcutting pause page once', async () => {
  const tracker = new InterfaceTracker();
  const components = archive(layer(4272, [4273]), label(4273, 6), layer(100, [101]), label(101, 6));
  components[0] = 0x11;
  components[1] = 0;
  tracker.setComponents(decodeInterfaceComponents(components));
  tracker.apply(packet('IF_SETTAB', [0, 1, 0]));
  let sent = 0;
  const actions = new HostDialogue(
    {
      npcs: () => ({ status: 'known', npcs: [] }),
      messages: () => ({ status: 'known', missed: false, messages: [] }),
      hasUnresolvedMovement: () => true,
      hasUnresolvedWalking: () => false,
      send: async () => {
        sent++;
        tracker.apply(packet('IF_CLOSE', []));
      },
    },
    tracker,
  );
  tracker.apply(open(100));
  assert.equal(await actions.continueWoodcuttingLevelUp(forever(), 0), 'none');
  assert.equal(sent, 0);
  tracker.apply(open(4272));
  assert.equal(await actions.continueWoodcuttingLevelUp(forever(), 0), 'continued');
  assert.equal(sent, 1);
  assert.equal(await actions.continueWoodcuttingLevelUp(forever(), 0), 'none');
  assert.equal(sent, 1);
});

test('composite continues unlock pages only directly after a continued level-up page', async () => {
  const tracker = new InterfaceTracker();
  const components = archive(
    layer(4272, [4273]),
    label(4273, 6),
    layer(306, [307]),
    label(307, 6),
    layer(100, [101]),
    label(101, 6),
  );
  components[0] = 0x11;
  components[1] = 0;
  tracker.setComponents(decodeInterfaceComponents(components));
  tracker.apply(packet('IF_SETTAB', [0, 1, 0]));
  let sent = 0;
  const actions = new HostDialogue(
    {
      npcs: () => ({ status: 'known', npcs: [] }),
      messages: () => ({ status: 'known', missed: false, messages: [] }),
      hasUnresolvedMovement: () => true,
      hasUnresolvedWalking: () => false,
      send: async () => {
        sent++;
        tracker.apply(open(sent === 1 ? 306 : 100));
      },
    },
    tracker,
  );
  // An unlock-style box without a preceding level-up page is left alone.
  tracker.apply(open(306));
  assert.equal(await actions.continueWoodcuttingLevelUp(forever(), 0), 'none');
  assert.equal(sent, 0);
  tracker.apply(open(4272));
  assert.equal(actions.levelUpChainOpen, false);
  assert.equal(await actions.continueWoodcuttingLevelUp(forever(), 0), 'continued');
  assert.equal(actions.levelUpChainOpen, true);
  assert.equal(await actions.continueWoodcuttingLevelUp(forever(), 0), 'continued');
  assert.equal(sent, 2);
  // The next page is not a level-up or unlock page: it is left untouched and the chain ends.
  assert.equal(await actions.continueWoodcuttingLevelUp(forever(), 0), 'none');
  assert.equal(actions.levelUpChainOpen, false);
  assert.equal(sent, 2);
});

test('composite continuation send failure leaves page suppressed and action gated', async () => {
  const tracker = new InterfaceTracker();
  const components = archive(layer(4272, [4273]), label(4273, 6));
  components[0] = 0x11;
  components[1] = 0;
  tracker.setComponents(decodeInterfaceComponents(components));
  tracker.apply(packet('IF_SETTAB', [0, 1, 0]));
  tracker.apply(open(4272));
  let sends = 0;
  const actions = new HostDialogue(
    {
      npcs: () => ({ status: 'known', npcs: [] }),
      messages: () => ({ status: 'known', missed: false, messages: [] }),
      hasUnresolvedMovement: () => true,
      hasUnresolvedWalking: () => false,
      send: async () => {
        sends++;
        throw new Error('uncertain send');
      },
    },
    tracker,
  );
  assert.equal(await actions.continueWoodcuttingLevelUp(forever(), 0), 'unknown');
  assert.equal(actions.mainActionUnresolved, true);
  assert.equal(await actions.continueWoodcuttingLevelUp(forever(), 0), 'none');
  assert.equal(sends, 1);
});

test('page text sent before a close-then-open survives, as when one modal replaces another', () => {
  const { tracker } = setup();
  // The server sends text immediately but defers the open to end of tick, closing the old modal first.
  tracker.apply(open(100));
  tracker.apply(say(201, 'Header'));
  tracker.apply(say(202, 'First'));
  tracker.apply(say(203, 'Second'));
  tracker.apply(packet('IF_CLOSE', []));
  tracker.apply(open(200));
  const page = tracker.dialogue().page;
  assert.equal(page.interfaceId, 200);
  assert.deepEqual(
    page.choices.map((choice) => choice.text),
    ['First', 'Second'],
  );
});

test('item-on-item validates both slots and observes a resulting interface change', async () => {
  const slots = [
    { slot: 2, item: 100, count: 1 },
    { slot: 5, item: 200, count: 2 },
  ];
  const { tracker, actions, sent, whenSent } = setup({
    inventory: () => ({ status: 'known', slots }),
  });
  const source = { slot: 2, item: 100 };
  const target = { slot: 5, item: 200 };
  assert.equal(
    (await actions.useInventoryOnInventory(source, { ...target, item: 201 }, forever())).reason,
    'item-unavailable',
  );
  assert.equal(
    (await actions.useInventoryOnInventory(source, source, forever())).reason,
    'item-unavailable',
  );
  assert.deepEqual(sent, []);
  whenSent(() => setTimeout(() => tracker.apply(packet('IF_OPENMAIN', [0, 200])), 30));
  const result = await actions.useInventoryOnInventory(source, target, forever());
  assert.equal(result.status, 'completed');
  assert.equal(result.reason, 'main-changed');
  assert.deepEqual(sent, [[136, 0, 200, 0, 5, 12, 142, 0, 100, 0, 2, 12, 142]]);
});

test('guarded item-on-item refuses a death newer than the script snapshot', async () => {
  const { actions, sent } = setup({
    inventory: () => ({
      status: 'known',
      slots: [
        { slot: 0, item: 1, count: 1 },
        { slot: 1, item: 2, count: 1 },
      ],
    }),
    messages: (after) => ({
      status: 'known',
      missed: false,
      messages: after < 1 ? [{ seq: 1, text: 'Oh dear you are dead!' }] : [],
    }),
  });
  const result = await actions.useInventoryOnInventory(
    { slot: 0, item: 1 },
    { slot: 1, item: 2 },
    forever(),
    { messageAfter: 0 },
  );
  assert.equal(result.reason, 'guard-death-observed');
  assert.equal(result.requestSent, false);
  assert.deepEqual(sent, []);
});

test('death and item changes during a guarded item-use remain unknown and gated', async () => {
  let died = false;
  let slots = [
    { slot: 0, item: 1, count: 1 },
    { slot: 1, item: 2, count: 1 },
  ];
  const messages = (after) => ({
    status: 'known',
    missed: false,
    messages: died && after < 1 ? [{ seq: 1, text: 'Oh dear you are dead!' }] : [],
  });
  const { actions, whenSent } = setup({ inventory: () => ({ status: 'known', slots }), messages });
  whenSent(() => {
    died = true;
    slots = [];
  });
  const result = await actions.useInventoryOnInventory(
    { slot: 0, item: 1 },
    { slot: 1, item: 2 },
    forever(),
    { messageAfter: 0 },
  );
  assert.deepEqual(
    [result.status, result.reason, result.requestSent],
    ['unknown', 'death-observed', true],
  );
  assert.equal(actions.mainActionUnresolved, true);
  assert.equal(
    (await actions.useInventoryOnInventory({ slot: 0, item: 1 }, { slot: 1, item: 2 }, forever()))
      .reason,
    'action-unresolved',
  );
});

test('item-on-item can report a newly observed chat interface without assuming its meaning', async () => {
  const { tracker, actions, whenSent } = setup({
    inventory: () => ({
      status: 'known',
      slots: [
        { slot: 0, item: 1, count: 1 },
        { slot: 1, item: 2, count: 1 },
      ],
    }),
  });
  whenSent(() => setTimeout(() => tracker.apply(open(100)), 30));
  const result = await actions.useInventoryOnInventory(
    { slot: 0, item: 1 },
    { slot: 1, item: 2 },
    forever(),
  );
  assert.equal(result.status, 'completed');
  assert.equal(result.reason, 'interface-changed');
});

test('an unconfirmed item-on-item request blocks subsequent actions', async () => {
  const { actions, sent } = setup({
    inventory: () => ({
      status: 'known',
      slots: [
        { slot: 0, item: 1, count: 1 },
        { slot: 1, item: 2, count: 1 },
      ],
    }),
  });
  const result = await actions.useInventoryOnInventory(
    { slot: 0, item: 1 },
    { slot: 1, item: 2 },
    soon(),
  );
  assert.equal(result.status, 'unknown');
  assert.equal(result.requestSent, true);
  assert.equal(
    (await actions.useInventoryOnInventory({ slot: 0, item: 1 }, { slot: 1, item: 2 }, forever()))
      .reason,
    'action-unresolved',
  );
  assert.equal(sent.length, 1);
});

test('sends one option for an NPC in view and completes when a dialogue page opens', async () => {
  const { tracker, actions, sent, whenSent } = setup();
  whenSent(() => setTimeout(() => (tracker.apply(say(101, 'Hi.')), tracker.apply(open(100))), 30));
  const outcome = await actions.interactNpc({ index: 9, type: 5 }, 1, forever());
  assert.deepEqual(sent, [[236, 0, 9]]);
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.reason, 'dialogue-opened');
  assert.deepEqual(outcome.page?.lines, ['Hi.']);
});

test('refuses without sending when the NPC, option or state is not usable', async () => {
  const { actions, sent } = setup();
  const reasons = [
    (await actions.interactNpc({ index: 9, type: 6 }, 1, forever())).reason,
    (await actions.interactNpc({ index: 8, type: 5 }, 1, forever())).reason,
    (await actions.interactNpc(null, 1, forever())).reason,
    (await actions.interactNpc({ index: 9, type: 5 }, 6, forever())).reason,
    (await actions.interactNpc({ index: 9, type: 5 }, 0, forever())).reason,
    (await actions.interactNpc({ index: 9, type: 5 }, 1, AbortSignal.abort())).reason,
  ];
  assert.deepEqual(reasons, [
    'npc-unavailable',
    'npc-unavailable',
    'npc-unavailable',
    'option-unavailable',
    'option-unavailable',
    'cancelled',
  ]);
  assert.equal(
    (await setup({ unresolved: true }).actions.interactNpc({ index: 9, type: 5 }, 1, forever()))
      .reason,
    'movement-unresolved',
  );
  const unknown = setup({ npcs: { status: 'unknown', npcs: [] } });
  assert.equal(
    (await unknown.actions.interactNpc({ index: 9, type: 5 }, 1, forever())).reason,
    'npcs-unavailable',
  );
  assert.deepEqual(sent, []);
});

test('NPC options must be offered by known client definitions', async () => {
  const missing = setup({ npcOptions: () => null });
  assert.equal(
    (await missing.actions.interactNpc({ index: 9, type: 5 }, 1, forever())).reason,
    'npc-options-unavailable',
  );
  const unoffered = setup();
  assert.equal(
    (await unoffered.actions.interactNpc({ index: 9, type: 5 }, 3, forever())).reason,
    'option-unavailable',
  );
  assert.equal(
    (await unoffered.actions.interactNpc({ index: 9, type: 5 }, 1, forever(), { until: 'wrong' }))
      .reason,
    'policy-unavailable',
  );
  assert.deepEqual([...missing.sent, ...unoffered.sent], []);
});

test('an offered NPC option can wait for an observed main-interface change', async () => {
  const { tracker, actions, sent, whenSent } = setup();
  whenSent(() => {
    tracker.apply(open(100));
    setTimeout(() => tracker.apply(packet('IF_OPENMAIN', [0, 200])), 30);
  });
  const outcome = await actions.interactNpc({ index: 9, type: 5 }, 2, forever(), {
    until: 'main-interface-changed',
  });
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.reason, 'main-interface-changed');
  assert.equal(sent.length, 1);
  assert.equal(tracker.mainInterface().main.id, 200);
});

test('an uncertain NPC action retains the action barrier', async () => {
  const { actions, sent } = setup();
  const outcome = await actions.interactNpc({ index: 9, type: 5 }, 2, soon(), {
    until: 'main-interface-changed',
  });
  assert.deepEqual([outcome.status, outcome.requestSent], ['unknown', true]);
  assert.equal(actions.mainActionUnresolved, true);
  assert.equal(
    (await actions.interactNpc({ index: 9, type: 5 }, 1, forever())).reason,
    'action-unresolved',
  );
  assert.equal(sent.length, 1);
});

test('stays unknown, never completed, when no dialogue opens before the deadline', async () => {
  const { actions, sent } = setup();
  const outcome = await actions.interactNpc({ index: 9, type: 5 }, 1, soon());
  assert.equal(outcome.status, 'unknown');
  assert.equal(outcome.reason, 'no-response-observed');
  assert.equal(outcome.requestSent, true);
  assert.equal(sent.length, 1);
});

test('continues once per page and completes when the page changes or closes', async () => {
  const { tracker, actions, sent, whenSent } = setup();
  assert.equal((await actions.continueDialogue(forever())).reason, 'continue-unavailable');
  tracker.apply(open(100));
  whenSent(() => setTimeout(() => tracker.apply(open(100)), 30));
  const next = await actions.continueDialogue(forever());
  assert.deepEqual(sent, [[72, 0, 104]]);
  assert.equal(next.reason, 'dialogue-advanced');
  whenSent(() => setTimeout(() => tracker.apply(packet('IF_CLOSE', [])), 30));
  const closed = await actions.continueDialogue(forever());
  assert.equal(closed.reason, 'dialogue-closed');
  assert.equal(closed.page, null);
  assert.equal(sent.length, 2);
});

test('guarded continuation refuses a changed page or interface before sending', async () => {
  const { tracker, actions, sent } = setup();
  tracker.apply(open(100));
  const page = tracker.dialogue().page;
  assert.equal(
    (
      await actions.continueDialogue(forever(), {
        page: page.page + 1,
        interfaceId: 100,
        speaker: 'none',
        choices: null,
      })
    ).reason,
    'continue-changed',
  );
  assert.equal(
    (
      await actions.continueDialogue(forever(), {
        page: page.page,
        interfaceId: 101,
        speaker: 'none',
        choices: null,
      })
    ).reason,
    'continue-changed',
  );
  tracker.apply(packet('IF_SETPLAYERHEAD', [0, 101]));
  assert.equal(tracker.dialogue().page.page, page.page);
  assert.equal(
    (
      await actions.continueDialogue(forever(), {
        page: page.page,
        interfaceId: 100,
        speaker: 'none',
        choices: null,
      })
    ).reason,
    'continue-changed',
  );
  assert.equal(sent.length, 0);
});

test('guarded continuation and choice refuse a newer death before sending', async () => {
  const messages = (after) => ({
    status: 'known',
    missed: false,
    messages: after < 1 ? [{ seq: 1, text: 'Oh dear you are dead!' }] : [],
  });
  const { tracker, actions, sent } = setup({ messages });
  tracker.apply(open(100));
  const first = tracker.dialogue().page;
  const continued = await actions.continueDialogue(forever(), {
    page: first.page,
    interfaceId: 100,
    speaker: 'none',
    choices: null,
    messageAfter: 0,
  });
  assert.equal(continued.reason, 'guard-death-observed');
  tracker.apply(say(202, 'Yes'));
  tracker.apply(say(203, 'No'));
  tracker.apply(open(200));
  const page = tracker.dialogue().page;
  const chosen = await actions.chooseDialogue(1, forever(), {
    page: page.page,
    text: 'Yes',
    messageAfter: 0,
  });
  assert.equal(chosen.reason, 'guard-death-observed');
  assert.deepEqual(sent, []);
});

test('death and dialogue closure during a guarded continuation remain unknown and gated', async () => {
  let died = false;
  const messages = (after) => ({
    status: 'known',
    missed: false,
    messages: died && after < 1 ? [{ seq: 1, text: 'Oh dear you are dead!' }] : [],
  });
  const { tracker, actions, whenSent } = setup({ messages });
  tracker.apply(open(100));
  const page = tracker.dialogue().page;
  whenSent(() => {
    died = true;
    tracker.apply(packet('IF_CLOSE', []));
  });
  const result = await actions.continueDialogue(forever(), {
    page: page.page,
    interfaceId: 100,
    speaker: 'none',
    choices: null,
    messageAfter: 0,
  });
  assert.deepEqual(
    [result.status, result.reason, result.requestSent],
    ['unknown', 'death-observed', true],
  );
  assert.equal(actions.mainActionUnresolved, true);
});

test('lost message history during a guarded continuation remains unknown', async () => {
  let missed = false;
  const messages = () => ({ status: 'known', missed, messages: [] });
  const { tracker, actions, whenSent } = setup({ messages });
  tracker.apply(open(100));
  const page = tracker.dialogue().page;
  whenSent(() => {
    missed = true;
    tracker.apply(packet('IF_CLOSE', []));
  });
  const result = await actions.continueDialogue(forever(), {
    page: page.page,
    interfaceId: 100,
    speaker: 'none',
    choices: null,
    messageAfter: 0,
  });
  assert.deepEqual(
    [result.status, result.reason, result.requestSent],
    ['unknown', 'message-evidence-lost', true],
  );
  assert.equal(actions.mainActionUnresolved, true);
});

test('a second continue on the same page is refused after the first was sent', async () => {
  const { tracker, actions, sent } = setup();
  tracker.apply(open(100));
  const first = await actions.continueDialogue(soon());
  assert.equal(first.status, 'unknown');
  const second = await actions.continueDialogue(soon());
  assert.equal(second.reason, 'continue-unavailable');
  assert.equal(sent.length, 1);
});

test('chooses an option once per page by its number', async () => {
  const { tracker, actions, sent, whenSent } = setup();
  tracker.apply(say(201, 'Pick'));
  tracker.apply(say(202, 'Yes'));
  tracker.apply(say(203, 'No'));
  tracker.apply(open(200));
  assert.equal((await actions.chooseDialogue(3, forever())).reason, 'choice-unavailable');
  whenSent(() => setTimeout(() => tracker.apply(packet('IF_CLOSE', [])), 30));
  const outcome = await actions.chooseDialogue(2, forever());
  assert.deepEqual(sent, [[9, 0, 203]]);
  assert.equal(outcome.status, 'completed');
  tracker.apply(say(202, 'Yes'));
  tracker.apply(say(203, 'No'));
  tracker.apply(open(200));
  whenSent(() => {});
  const again = await actions.chooseDialogue(1, soon());
  assert.equal(again.status, 'unknown');
  assert.equal(again.requestSent, true);
  assert.equal((await actions.chooseDialogue(1, soon())).reason, 'choice-already-sent');
});

test('an expected dialogue choice is refused if the page or text changed', async () => {
  const { tracker, actions, sent } = setup();
  tracker.apply(say(202, 'Yes'));
  tracker.apply(say(203, 'No'));
  tracker.apply(open(200));
  const page = tracker.dialogue().page.page;
  assert.equal(
    (await actions.chooseDialogue(1, forever(), { page: page - 1, text: 'Yes' })).reason,
    'choice-changed',
  );
  assert.equal(
    (await actions.chooseDialogue(1, forever(), { page, text: 'No' })).reason,
    'choice-changed',
  );
  assert.deepEqual(sent, []);
});

test('a person acting during a request leaves it unknown', async () => {
  const { actions, whenSent } = setup();
  whenSent(() => setTimeout(() => actions.noteHumanInput(), 30));
  const outcome = await actions.interactNpc({ index: 9, type: 5 }, 1, forever());
  assert.equal(outcome.status, 'unknown');
  assert.equal(outcome.reason, 'human-input-observed');
});

test('only one request runs at a time, and a lost session is unknown', async () => {
  const { tracker, actions } = setup();
  const first = actions.interactNpc({ index: 9, type: 5 }, 1, forever());
  const second = await actions.interactNpc({ index: 9, type: 5 }, 1, forever());
  assert.equal(second.reason, 'action-in-progress');
  tracker.invalidate();
  assert.equal((await first).reason, 'session-lost');
});

test('presses an exact observed main button once and reports only the observed close', async () => {
  const { tracker, actions, sent, whenSent } = setup();
  tracker.apply(say(201, 'Question'));
  tracker.apply(say(202, 'Choice'));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  const ambiguous = tracker.mainInterface().main;
  assert.equal(
    (
      await actions.pressMainButton(
        { interfaceId: ambiguous.id, revision: ambiguous.revision, component: 202 },
        forever(),
      )
    ).reason,
    'button-ambiguous',
  );
  tracker.apply(packet('IF_SETHIDE', [0, 203, 1]));
  const snapshot = tracker.mainInterface().main;
  const target = { interfaceId: snapshot.id, revision: snapshot.revision, component: 202 };
  assert.equal(
    (await actions.pressMainButton({ ...target, revision: target.revision - 1 }, forever())).reason,
    'main-changed',
  );
  assert.equal(
    (await actions.pressMainButton({ ...target, component: 201 }, forever())).reason,
    'button-unavailable',
  );
  whenSent(() => setTimeout(() => tracker.apply(packet('IF_CLOSE', [])), 30));
  const result = await actions.pressMainButton(target, forever());
  assert.deepEqual(sent, [[9, 0, 202]]);
  assert.equal(result.status, 'completed');
  assert.equal(result.reason, 'main-closed');
  assert.equal(actions.mainActionUnresolved, false);
});

test('an unconfirmed main button remains gated against later actions', async () => {
  const { tracker, actions, sent } = setup();
  tracker.apply(packet('IF_SETHIDE', [0, 203, 1]));
  tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  const snapshot = tracker.mainInterface().main;
  const target = { interfaceId: snapshot.id, revision: snapshot.revision, component: 202 };
  const first = await actions.pressMainButton(target, soon());
  assert.equal(first.status, 'unknown');
  assert.equal(first.requestSent, true);
  assert.equal(actions.mainActionUnresolved, true);
  assert.equal((await actions.pressMainButton(target, soon())).reason, 'action-unresolved');
  assert.equal(
    (await actions.interactNpc({ index: 9, type: 5 }, 1, soon())).reason,
    'action-unresolved',
  );
  assert.equal(sent.length, 1);
});

test('requests only an observed item and validated option and reports an opened interface', async () => {
  const { tracker, actions, sent, whenSent } = setup();
  for (const target of [
    { slot: 3, item: 10, option: 1 },
    { slot: 4, item: 11, option: 1 },
    { slot: 4, item: 10, option: 2 },
  ]) {
    const refused = await actions.interactInventory(target, forever());
    assert.equal(refused.requestSent, false);
  }
  whenSent(() => setTimeout(() => tracker.apply(packet('IF_OPENMAIN', [0, 200])), 30));
  const outcome = await actions.interactInventory({ slot: 4, item: 10, option: 1 }, forever());
  assert.deepEqual(sent, [[185, 0, 10, 0, 4, 12, 142]]);
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.reason, 'main-changed');
  assert.equal(outcome.view.main.id, 200);
});

test('human interference and a lost session keep a sent interface action unresolved', async () => {
  const human = setup();
  human.tracker.apply(packet('IF_SETHIDE', [0, 203, 1]));
  human.tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  let main = human.tracker.mainInterface().main;
  human.whenSent(() => setTimeout(() => human.actions.noteHumanInput(), 20));
  let result = await human.actions.pressMainButton(
    { interfaceId: main.id, revision: main.revision, component: 202 },
    forever(),
  );
  assert.equal(result.reason, 'human-input-observed');
  assert.equal(human.actions.mainActionUnresolved, true);

  const lost = setup();
  lost.tracker.apply(packet('IF_SETHIDE', [0, 203, 1]));
  lost.tracker.apply(packet('IF_OPENMAIN', [0, 200]));
  main = lost.tracker.mainInterface().main;
  lost.whenSent(() => setTimeout(() => lost.tracker.invalidate(), 20));
  result = await lost.actions.pressMainButton(
    { interfaceId: main.id, revision: main.revision, component: 202 },
    forever(),
  );
  assert.equal(result.reason, 'session-lost');
  assert.equal(lost.actions.mainActionUnresolved, true);
});
