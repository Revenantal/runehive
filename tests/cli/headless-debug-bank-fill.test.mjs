import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../../tools/headless-client/scripts/general/debug-bank-fill.mjs';
import { loadSampleScript } from '../../tools/headless-client/script-catalogue.mjs';
import { createActionGate } from '../../tools/headless-client/action-gate.mjs';

function fixture({
  grantUnknown = false,
  depositUnknown = false,
  merge = false,
  noRemoval = false,
  failAt = 1,
  missingLabel = false,
  throwAt = 0,
} = {}) {
  let slots = [{ slot: 0, item: 999, count: 3, name: 'Kept' }];
  const grants = [];
  const deposits = [];
  const player = {
    inventory: () => ({ backpack: { status: 'known', slots: slots.map((s) => ({ ...s })) } }),
    containers: () => ({
      status: 'known',
      interfaceId: 5292,
      containers: [
        {
          component: 2006,
          slots: slots.map((s) => ({ ...s })),
          options: missingLabel
            ? [{ number: 1 }, { number: 2, label: null }]
            : [{ number: 4, label: 'Deposit all' }],
        },
      ],
    }),
    async devGive(name) {
      grants.push(name);
      if (grants.length === throwAt) throw new Error('unavailable');
      if (grantUnknown && grants.length === failAt) return { status: 'unknown' };
      if (merge) slots[0].count++;
      else slots.push({ slot: 1, item: 123, count: 1, name: name.replaceAll('_', ' ') });
      return { status: 'observed', item: 123 };
    },
    async interactContainer(target) {
      deposits.push(target);
      if (depositUnknown) return { status: 'unknown', requestSent: true };
      if (!noRemoval) slots = slots.filter((s) => s.slot !== target.slot);
      return { status: 'completed' };
    },
  };
  return { player, grants, deposits, slots: () => slots };
}
const signal = () => new AbortController().signal;

test('catalogued debug fill deposits only newly observed slots and keeps original inventory', async () => {
  assert.equal((await loadSampleScript('general/debug-bank-fill.mjs')).run, run);
  const f = fixture();
  const result = await run(f.player, signal());
  assert.equal(result.status, 'success');
  assert.equal(f.grants.length, 55);
  assert.equal(new Set(f.grants).size, 55);
  assert.deepEqual(
    f.grants,
    ['bronze', 'iron', 'steel', 'black', 'mithril'].flatMap((metal) =>
      [
        'axe',
        'sword',
        'dagger',
        'full_helm',
        'med_helm',
        'sq_shield',
        'kiteshield',
        'chainbody',
        'platebody',
        'platelegs',
        'plateskirt',
      ].map((item) => `${metal}_${item}`),
    ),
  );
  assert.match(result.message, /Verified deposits 55\/55/);
  assert.equal(f.deposits.length, 55);
  assert.ok(f.deposits.every((target) => target.slot === 1));
  assert.deepEqual(f.slots(), [{ slot: 0, item: 999, count: 3, name: 'Kept' }]);
});

test('unknown outcomes and missing disappearance stop before any further grants', async () => {
  for (const options of [
    { grantUnknown: true },
    { depositUnknown: true },
    { noRemoval: true },
    { merge: true },
  ]) {
    const f = fixture(options);
    assert.equal((await run(f.player, signal())).status, 'warning');
    assert.equal(f.grants.length, 1);
    assert.equal(f.deposits.length, options.grantUnknown || options.merge ? 0 : 1);
  }
});

test('requires a dev capability and an open bank before granting', async () => {
  const f = fixture();
  delete f.player.devGive;
  assert.equal((await run(f.player, signal())).status, 'warning');
  const closed = fixture();
  closed.player.containers = () => ({ status: 'known', interfaceId: null });
  assert.equal((await run(closed.player, signal())).status, 'warning');
  assert.equal(closed.grants.length, 0);
});

test('reports exact verified progress and attempted item after a partial batch or exception', async () => {
  for (const options of [{ grantUnknown: true, failAt: 13 }, { throwAt: 13 }]) {
    const f = fixture(options);
    const result = await run(f.player, signal());
    assert.equal(result.status, 'warning');
    assert.match(result.message, /verified deposits 12\/55; item iron_sword; grant in flight/);
    assert.equal(f.grants.length, 13);
    assert.equal(f.deposits.length, 12);
  }
});

test('missing option labels halt safely with verified count and no deposit', async () => {
  const f = fixture({ missingLabel: true });
  const result = await run(f.player, signal());
  assert.match(
    result.message,
    /observed deposit unavailable; verified deposits 0\/55; item bronze_axe; grant observed/,
  );
  assert.equal(f.grants.length, 1);
  assert.equal(f.deposits.length, 0);
});

test('cancellation while a grant waits for an event handler never starts the grant', async () => {
  const f = fixture();
  const gate = createActionGate();
  const controller = new AbortController();
  let release;
  const handler = gate.runExclusive({}, () => new Promise((resolve) => (release = resolve)));
  await new Promise((resolve) => setImmediate(resolve));
  const result = run(gate.wrapActive(f.player), controller.signal);
  controller.abort();
  assert.match((await result).message, /verified deposits 0\/55/);
  release();
  await handler;
  assert.equal(f.grants.length, 0);
});

test('cancellation at the final completed deposit reports all verified progress', async () => {
  const f = fixture();
  const controller = new AbortController();
  const deposit = f.player.interactContainer;
  f.player.interactContainer = async (...args) => {
    const result = await deposit(...args);
    if (f.deposits.length === 55) controller.abort();
    return result;
  };
  const result = await run(f.player, controller.signal);
  assert.equal(result.status, 'warning');
  assert.match(
    result.message,
    /cancelled; verified deposits 55\/55; item mithril_plateskirt; deposit disappearance verified/,
  );
});

test('preflight and cancellation halts report zero verified deposits', async () => {
  const f = fixture();
  delete f.player.devGive;
  assert.match((await run(f.player, signal())).message, /verified deposits 0\/55; item none/);
  const controller = new AbortController();
  controller.abort();
  const cancelled = fixture();
  assert.match(
    (await run(cancelled.player, controller.signal)).message,
    /verified deposits 0\/55; item bronze_axe; not requested/,
  );
  assert.equal(cancelled.grants.length, 0);
});

test('a submitted grant or a display-name match without the observed item ID never deposits', async () => {
  for (const outcome of [{ status: 'submitted' }, { status: 'observed', item: 456 }]) {
    const f = fixture();
    const give = f.player.devGive;
    f.player.devGive = async (...args) => {
      await give(...args);
      return outcome;
    };
    assert.equal((await run(f.player, signal())).status, 'warning');
    assert.equal(f.grants.length, 1);
    assert.equal(f.deposits.length, 0);
  }
});
