import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeInterfaceComponents } from '../src/interface/components.ts';
import { HostDialogue } from '../src/session/host-dialogue.ts';
import { InterfaceTracker } from '../src/state/interfaces.ts';
import { archive, itemGrid, positionedLayer } from './interface-fixture.mjs';

const packet = (name, bytes) => ({ name, payload: Uint8Array.from(bytes) });

function setup() {
  const tracker = new InterfaceTracker();
  tracker.setComponents(
    decodeInterfaceComponents(
      archive(
        positionedLayer(1, [{ id: 2, x: 0, y: 0 }], 100, 70, 0),
        positionedLayer(2, [{ id: 3, x: 5, y: 5 }], 100, 70, 212),
        itemGrid(3, { width: 2, height: 6 }),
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
  const state = { slots };
  const sent = [];
  let onSend = () => {};
  const actions = new HostDialogue(
    {
      container: (component) =>
        component === 3
          ? { status: 'known', slots: state.slots }
          : { status: 'unknown', slots: [] },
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
