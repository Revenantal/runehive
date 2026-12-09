import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HostDialogue } from '../src/session/host-dialogue.ts';

function setup() {
  const state = { mode: 'item', sequence: 1, generation: 1, available: true };
  const sent = [];
  let onSend = () => {};
  const tracker = {
    dialogue: () => ({ status: 'known', page: null }),
    interfaces: () => ({
      status: 'known',
      open: { main: 5292, side: 2005, chat: null, overlay: null },
    }),
    mainInterface: () => ({ status: 'known', main: null }),
  };
  const actions = new HostDialogue(
    {
      npcs: () => ({ status: 'known', npcs: [] }),
      hasUnresolvedMovement: () => false,
      bankMode: () =>
        state.available
          ? { mode: state.mode, sequence: state.sequence, generation: state.generation }
          : null,
      send: async (build) => {
        sent.push([...build({ nextInt: 0 })]);
        onSend();
      },
    },
    tracker,
  );
  return {
    actions,
    sent,
    state,
    whenSent: (fn) => {
      onSend = fn;
    },
  };
}

test('selects Note and Item with ordinary interface buttons and later server reports', async () => {
  const { actions, sent, state, whenSent } = setup();
  whenSent(() => {
    state.mode = 'note';
    state.sequence++;
  });
  assert.equal(
    (await actions.setBankMode('note', AbortSignal.timeout(500))).reason,
    'bank-mode-observed',
  );
  assert.deepEqual(sent[0].slice(1), [5386 >> 8, 5386 & 255]);
  whenSent(() => {
    state.mode = 'item';
    state.sequence++;
  });
  assert.equal(
    (await actions.setBankMode('item', AbortSignal.timeout(500))).reason,
    'bank-mode-observed',
  );
  assert.deepEqual(sent[1].slice(1), [5387 >> 8, 5387 & 255]);
});

test('requires current bank evidence and blocks retry after unconfirmed request', async () => {
  const { actions, sent, state } = setup();
  state.available = false;
  assert.equal((await actions.setBankMode('note', AbortSignal.timeout(200))).requestSent, false);
  state.available = true;
  const result = await actions.setBankMode('note', AbortSignal.timeout(150));
  assert.equal(result.status, 'unknown');
  assert.equal(result.requestSent, true);
  assert.equal(
    (await actions.setBankMode('note', AbortSignal.timeout(100))).reason,
    'action-unresolved',
  );
  assert.equal(sent.length, 1);
});
