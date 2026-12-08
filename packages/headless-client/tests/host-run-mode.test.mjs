import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeInterfaceComponents } from '../src/interface/components.ts';
import { HostDialogue } from '../src/session/host-dialogue.ts';
import { InterfaceTracker } from '../src/state/interfaces.ts';
import { archive, label, layer } from './interface-fixture.mjs';

const packet = (name, bytes) => ({ name, payload: Uint8Array.from(bytes) });

function setup({ mode = 'walk', percent = 80, controls = true, unresolved = false } = {}) {
  const tracker = new InterfaceTracker();
  tracker.setComponents(decodeInterfaceComponents(archive(layer(100, [101]), label(101, 6))));
  tracker.apply(packet('IF_SETTAB', [0, 1, 0]));
  const state = { mode, percent, controls };
  const sent = [];
  let onSend = () => {};
  const actions = new HostDialogue(
    {
      runMode: () =>
        state.mode ? { status: 'known', mode: state.mode } : { status: 'unknown', mode: null },
      runEnergy: () =>
        state.percent === null
          ? { status: 'unknown', percent: null }
          : { status: 'known', percent: state.percent },
      controlsTabAssigned: () => state.controls,
      npcs: () => ({ status: 'known', npcs: [] }),
      hasUnresolvedMovement: () => unresolved,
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

test('enabling run sends only the run button and completes on the observed setting', async () => {
  const { actions, sent, state, whenSent } = setup();
  whenSent(() =>
    setTimeout(() => {
      state.mode = 'run';
    }, 30),
  );
  const result = await actions.setRunMode('run', forever());
  assert.equal(result.status, 'completed');
  assert.equal(result.reason, 'run-mode-observed');
  assert.equal(result.requestSent, true);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].slice(1), [0, 153]);
});

test('disabling run uses the walk button', async () => {
  const { actions, sent, state, whenSent } = setup({ mode: 'run' });
  whenSent(() => setTimeout(() => (state.mode = 'walk'), 30));
  assert.equal((await actions.setRunMode('walk', forever())).status, 'completed');
  assert.deepEqual(sent[0].slice(1), [0, 152]);
});

test('an already-set mode sends nothing', async () => {
  const { actions, sent } = setup({ mode: 'run' });
  const result = await actions.setRunMode('run', forever());
  assert.deepEqual(
    [result.status, result.reason, result.requestSent],
    ['unknown', 'already-set', false],
  );
  assert.deepEqual(sent, []);
});

test('unknown state, missing controls, no energy and open pages are refused unsent', async () => {
  const cases = [
    [{ mode: null }, 'run-mode-unavailable'],
    [{ controls: false }, 'controls-unavailable'],
    [{ percent: null }, 'energy-unavailable'],
    [{ percent: 0 }, 'insufficient-energy'],
    [{ unresolved: true }, 'movement-unresolved'],
  ];
  for (const [options, reason] of cases) {
    const { actions, sent } = setup(options);
    const result = await actions.setRunMode('run', forever());
    assert.deepEqual(
      [result.status, result.reason, result.requestSent],
      ['unknown', reason, false],
    );
    assert.deepEqual(sent, []);
  }
  const { actions, sent, tracker } = setup();
  tracker.apply(packet('IF_OPENCHAT', [0, 100]));
  assert.equal((await actions.setRunMode('run', forever())).requestSent, false);
  assert.deepEqual(sent, []);
  const side = setup();
  side.tracker.apply(packet('IF_OPENSIDE', [0, 100]));
  assert.equal((await side.actions.setRunMode('run', forever())).reason, 'interface-open');
  assert.deepEqual(side.sent, []);
  assert.equal((await setup().actions.setRunMode('jog', forever())).reason, 'invalid-mode');
});

test('walking can be requested at zero energy', async () => {
  const { actions, sent, state, whenSent } = setup({ mode: 'run', percent: 0 });
  whenSent(() => setTimeout(() => (state.mode = 'walk'), 30));
  assert.equal((await actions.setRunMode('walk', forever())).status, 'completed');
  assert.equal(sent.length, 1);
});

test('an unconfirmed request stays unknown and blocks another action', async () => {
  const { actions, sent } = setup();
  const result = await actions.setRunMode('run', soon());
  assert.deepEqual([result.status, result.requestSent], ['unknown', true]);
  assert.equal((await actions.setRunMode('run', forever())).reason, 'action-unresolved');
  assert.equal(sent.length, 1);
});

test('a person acting during the request makes the outcome unknown', async () => {
  const { actions, whenSent } = setup();
  const pending = actions.setRunMode('run', forever());
  actions.noteHumanInput();
  whenSent(() => {});
  assert.equal((await pending).reason, 'human-input-observed');
});
