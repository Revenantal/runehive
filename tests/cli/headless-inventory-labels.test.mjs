import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createInventoryLabels,
  describeContainer,
} from '../../tools/headless-client/inventory-labels.mjs';
import { evidenceEvent } from '../../tools/headless-client/monitor-player.mjs';

/** One synthetic item definition: a name and nothing else. */
const record = (name) => [2, ...Buffer.from(`${name}\n`, 'latin1'), 0];
const first = record('Synthetic axe');
const second = record('Synthetic coin');
const index = Uint8Array.from([0, 2, 0, first.length, 0, second.length]);
const data = Uint8Array.from([0, 0, ...first, ...second]);
const components = new Map([
  [10, { id: 10, type: 2, objectOptions: true, options: [] }],
  [11, { id: 11, type: 2, objectOptions: false, options: ['Remove', null, null, null, null] }],
  [12, { id: 12, type: 0, objectOptions: false, options: [] }],
]);

test('containers are classified from interface data only', () => {
  assert.equal(describeContainer(components.get(10)), 'backpack-style');
  assert.equal(describeContainer(components.get(11)), 'equipment-style');
  assert.equal(describeContainer(components.get(12)), 'other');
  assert.equal(describeContainer(undefined), 'unknown');
});

test('names are unavailable until loaded and stay unavailable after a failure', async () => {
  const labels = createInventoryLabels({
    load: async () => ({ items: { index, data }, components }),
  });
  assert.equal(labels.itemName(0), null);
  assert.equal(labels.container(10), 'unknown');
  assert.equal(await labels.prepare(), true);
  assert.equal(labels.itemName(0), 'Synthetic axe');
  assert.equal(labels.itemName(1), 'Synthetic coin');
  assert.equal(labels.itemName(7), null);
  assert.equal(labels.container(11), 'equipment-style');
  const failing = createInventoryLabels({
    load: async () => {
      throw new Error('unavailable');
    },
  });
  assert.equal(await failing.prepare(), false);
  assert.equal(failing.itemName(0), null);
});

test('slot-change events carry names and the container only when known', async () => {
  const labels = createInventoryLabels({
    load: async () => ({ items: { index, data }, components }),
  });
  const item = {
    kind: 'inventory',
    component: 11,
    slot: 3,
    before: { item: null, count: 0 },
    after: { item: 0, count: 1 },
  };
  assert.deepEqual(evidenceEvent(item).details, {
    component: 11,
    slot: 3,
    beforeItem: -1,
    beforeCount: 0,
    afterItem: 0,
    afterCount: 1,
  });
  await labels.prepare();
  assert.deepEqual(evidenceEvent(item, labels).details, {
    component: 11,
    container: 'equipment-style',
    slot: 3,
    beforeItem: -1,
    beforeCount: 0,
    afterItem: 0,
    afterName: 'Synthetic axe',
    afterCount: 1,
  });
});
