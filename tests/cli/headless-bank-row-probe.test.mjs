import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from '../../tools/headless-client/scripts/general/bank-row-probe.mjs';
import { loadSampleScript } from '../../tools/headless-client/script-catalogue.mjs';
import { createScriptRunner } from '../../tools/headless-client/script-runner.mjs';

function setup({ lower = true, change = false, unavailable = false, limit = 64 } = {}) {
  let offset = 0;
  let calls = 0;
  const moves = [];
  const player = {
    inventory: () => ({
      backpack: {
        status: unavailable ? 'unknown' : 'known',
        slots: [{ slot: 0, item: 1, count: 2 }],
      },
      worn: { status: 'known', slots: [] },
    }),
    containers: () => ({
      status: 'known',
      interfaceId: 5292,
      revision: change && calls > 1 ? 2 : 1,
      containers: [
        {
          component: 5382,
          scroll: { offset, limit },
          slots:
            offset === 0
              ? [{ slot: 0, item: 2, count: 1 }]
              : lower
                ? [{ slot: 48, item: 7, count: 3 }]
                : [],
        },
      ],
    }),
    scrollContainer: (_component, value) => {
      calls++;
      moves.push(value);
      offset = value;
      return value;
    },
  };
  return { player, moves };
}

test('records inventory and reverifies a lower observed slot after returning to top', async () => {
  const { player, moves } = setup();
  const result = await run(player, new AbortController().signal);
  assert.equal(result.status, 'success');
  assert.match(result.message, /API-only/);
  assert.deepEqual(moves, [0, 32, 0, 32]);
  assert.match(result.message, /slot 48, item 7, count 3, offset 32/);
  assert.match(result.message, /inventory unchanged/);
});

test('halts on unavailable inventory, changing bank, no lower slot, and excessive bounds', async () => {
  for (const options of [
    { unavailable: true },
    { change: true },
    { lower: false },
    { limit: 5000 },
  ]) {
    const { player } = setup(options);
    const result = await run(player, new AbortController().signal);
    assert.equal(result.status, 'warning');
  }
});

test('refuses a closed bank and an inventory change, and can be rerun safely', async () => {
  const closed = setup();
  closed.player.containers = () => ({ status: 'known', interfaceId: null, containers: [] });
  assert.equal((await run(closed.player, new AbortController().signal)).status, 'warning');
  assert.deepEqual(closed.moves, []);

  const changed = setup();
  const inventory = changed.player.inventory;
  let calls = 0;
  changed.player.inventory = () => {
    const view = inventory();
    if (++calls > 1) view.backpack.slots[0].count++;
    return view;
  };
  assert.equal((await run(changed.player, new AbortController().signal)).status, 'warning');

  const stable = setup();
  assert.equal((await run(stable.player, new AbortController().signal)).status, 'success');
  assert.equal((await run(stable.player, new AbortController().signal)).status, 'success');
});

test('cancelled probe never scrolls', async () => {
  const { player, moves } = setup();
  const controller = new AbortController();
  controller.abort();
  const result = await run(player, controller.signal);
  assert.equal(result.status, 'warning');
  assert.deepEqual(moves, []);
});

test('refuses a changed previously observed slot and a refused scroll', async () => {
  const changed = setup();
  const base = changed.player.containers;
  let views = 0;
  changed.player.containers = () => {
    const view = base();
    views++;
    if (views >= 4 && view.containers[0].slots[0]) view.containers[0].slots[0].count = 9;
    return view;
  };
  const first = await run(changed.player, new AbortController().signal);
  assert.equal(first.status, 'warning');
  const refused = setup();
  refused.player.scrollContainer = () => null;
  const second = await run(refused.player, new AbortController().signal);
  assert.equal(second.status, 'warning');
});

test('catalogue sample reports bounded evidence through the existing script runner', async () => {
  const { player } = setup();
  const events = [];
  const runner = createScriptRunner({
    player,
    load: loadSampleScript,
    notify: (method, value) => {
      if (method === 'event') events.push(value);
    },
    signal: new AbortController().signal,
  });
  const execution = await runner.start('general/bank-row-probe.mjs', 'viewer');
  await execution.done;
  const ended = events.find((event) => event.name === 'script-ended');
  assert.match(ended.details.message, /slot 48, item 7, count 3, offset 32/);
  assert.ok(ended.details.message.length <= 200);
  assert.equal(ended.level, 'info');
});
