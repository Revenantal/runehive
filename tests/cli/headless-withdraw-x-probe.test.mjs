import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from '../../tools/headless-client/scripts/general/withdraw-x-probe.mjs';

function setup(outcome = { status: 'completed', requestSent: true }) {
  let sent = 0;
  const initial = { slot: 0, item: 1, count: 1 };
  const player = {
    inventory: () => ({
      backpack: {
        status: 'known',
        slots:
          sent && outcome.status === 'completed'
            ? [initial, { slot: 1, item: 7, count: 2 }]
            : [initial],
      },
      worn: { status: 'known', slots: [] },
    }),
    containers: () => ({
      status: 'known',
      interfaceId: 5292,
      containers: [
        {
          component: 5382,
          scroll: { offset: 0, limit: 0 },
          options: [{ number: 3, label: 'Withdraw X' }],
          slots: [{ slot: 4, item: 7, count: sent && outcome.status === 'completed' ? 8 : 10 }],
        },
      ],
    }),
    scrollContainer: (_component, offset) => offset,
    withdrawX: async (target, count) => {
      sent++;
      assert.deepEqual(target, { component: 5382, slot: 4, item: 7, option: 3 });
      assert.equal(count, 2);
      return outcome;
    },
  };
  return { player, count: () => sent };
}

test('withdraws once and reports only observed deltas', async () => {
  const { player, count } = setup();
  const result = await run(player, new AbortController().signal);
  assert.equal(result.status, 'success');
  assert.match(result.message, /bank slot 4 item 7 changed 10 to 8/);
  assert.match(result.message, /Attribution is not proof/);
  assert.equal(count(), 1);
});

test('unknown action stops without retry', async () => {
  const { player, count } = setup({ status: 'unknown', requestSent: true });
  const result = await run(player, new AbortController().signal);
  assert.equal(result.status, 'warning');
  assert.match(result.message, /unknown; sent true/);
  assert.equal(count(), 1);
});

test('refuses absent bank, lack of space, existing stack and cancellation without sending', async () => {
  for (const kind of ['bank', 'space', 'existing', 'cancel']) {
    const { player, count } = setup();
    if (kind === 'bank') player.containers = () => ({ status: 'unknown' });
    if (kind === 'space')
      player.inventory = () => ({
        backpack: {
          status: 'known',
          slots: Array.from({ length: 27 }, (_, slot) => ({ slot, item: 1, count: 1 })),
        },
        worn: { status: 'known', slots: [] },
      });
    if (kind === 'existing')
      player.inventory = () => ({
        backpack: { status: 'known', slots: [{ slot: 0, item: 7, count: 1 }] },
        worn: { status: 'known', slots: [] },
      });
    const controller = new AbortController();
    if (kind === 'cancel') controller.abort();
    assert.equal((await run(player, controller.signal)).status, 'warning');
    assert.equal(count(), 0);
  }
});

test('scans lower rows without dispatching if the bank changes', async () => {
  const { player, count } = setup();
  let offset = 0;
  let calls = 0;
  player.scrollContainer = (_component, value) => {
    offset = value;
    return value;
  };
  player.containers = () => ({
    status: 'known',
    interfaceId: 5292,
    revision: calls++ > 1 ? 2 : 1,
    containers: [
      {
        component: 5382,
        scroll: { offset, limit: 64 },
        options: [{ number: 3, label: 'Withdraw X' }],
        slots: [],
      },
    ],
  });
  const result = await run(player, new AbortController().signal);
  assert.equal(result.status, 'warning');
  assert.match(result.message, /changed during scan/);
  assert.equal(count(), 0);
});
