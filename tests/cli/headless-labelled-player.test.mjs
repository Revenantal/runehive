import assert from 'node:assert/strict';
import { test } from 'node:test';
import { labelledPlayer } from '../../tools/headless-client/labelled-player.mjs';

const view = {
  backpack: { status: 'known', slots: [{ slot: 0, item: 1277, count: 1 }] },
  worn: { status: 'unknown', slots: [] },
};
const player = Object.freeze({ position: () => ({ status: 'unknown' }), inventory: () => view });

test('adds names only to observed slots and keeps ids', () => {
  const asked = [];
  const labels = {
    ready: () => true,
    itemName: (id) => (asked.push(id), 'Bronze axe'),
  };
  const result = labelledPlayer(player, labels).inventory();
  assert.equal(result.names, 'ready');
  assert.deepEqual(result.backpack.slots, [{ slot: 0, item: 1277, count: 1, name: 'Bronze axe' }]);
  assert.deepEqual(result.worn, { status: 'unknown', slots: [] });
  assert.deepEqual(asked, [1277]);
  assert.equal(view.backpack.slots[0].name, undefined);
});

test('reports names as unavailable, not absent, until definitions load', () => {
  const labels = { ready: () => false, itemName: () => assert.fail('must not look up') };
  const result = labelledPlayer(player, labels).inventory();
  assert.equal(result.names, 'unavailable');
  assert.deepEqual(result.backpack.slots, [{ slot: 0, item: 1277, count: 1, name: null }]);
  assert.equal(Object.isFrozen(labelledPlayer(player, labels)), true);
});
