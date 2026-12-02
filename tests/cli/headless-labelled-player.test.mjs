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

test('adds name and options to observed NPCs only once definitions are loaded', () => {
  const npcPlayer = Object.freeze({
    npcs: () => ({
      status: 'known',
      npcs: [{ index: 4, type: 7, tile: null }],
    }),
  });
  const ready = labelledPlayer(npcPlayer, {
    ready: () => true,
    npc: (type) => ({ name: `type ${type}`, options: ['Talk-to'] }),
  }).npcs();
  assert.equal(ready.names, 'ready');
  assert.deepEqual(ready.npcs[0], {
    index: 4,
    type: 7,
    tile: null,
    name: 'type 7',
    options: ['Talk-to'],
  });
  const notReady = labelledPlayer(npcPlayer, {
    ready: () => false,
    npc: () => assert.fail('must not look up'),
  }).npcs();
  assert.equal(notReady.names, 'unavailable');
  assert.equal(notReady.npcs[0].name, null);
  assert.deepEqual(notReady.npcs[0].options, []);
});

test('names ground items only once definitions are loaded', () => {
  const ground = Object.freeze({
    groundItems: () => ({
      status: 'known',
      items: [{ item: 1511, count: 2, tile: { x: 1, z: 2, level: 0 } }],
    }),
  });
  const ready = labelledPlayer(ground, { ready: () => true, itemName: () => 'Logs' }).groundItems();
  assert.equal(ready.names, 'ready');
  assert.deepEqual(ready.items[0], {
    item: 1511,
    count: 2,
    tile: { x: 1, z: 2, level: 0 },
    name: 'Logs',
  });
  const notReady = labelledPlayer(ground, {
    ready: () => false,
    itemName: () => assert.fail('must not look up'),
  }).groundItems();
  assert.equal(notReady.names, 'unavailable');
  assert.equal(notReady.items[0].name, null);
});
