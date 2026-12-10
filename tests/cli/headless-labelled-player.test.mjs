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
    itemNoted: () => false,
    inventoryOptions: () => [{ number: 1, label: 'Wield' }],
  };
  const result = labelledPlayer(player, labels).inventory();
  assert.equal(result.names, 'ready');
  assert.deepEqual(result.backpack.slots, [
    {
      slot: 0,
      item: 1277,
      count: 1,
      name: 'Bronze axe',
      noted: false,
      options: [{ number: 1, label: 'Wield' }],
    },
  ]);
  assert.deepEqual(result.worn, { status: 'unknown', slots: [] });
  assert.deepEqual(asked, [1277]);
  assert.equal(view.backpack.slots[0].name, undefined);
});

test('reports names as unavailable, not absent, until definitions load', () => {
  const labels = { ready: () => false, itemName: () => assert.fail('must not look up') };
  const result = labelledPlayer(player, labels).inventory();
  assert.equal(result.names, 'unavailable');
  assert.deepEqual(result.backpack.slots, [
    { slot: 0, item: 1277, count: 1, name: null, noted: null, options: null },
  ]);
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
    npc: (type) => ({ name: `type ${type}`, options: [{ number: 1, label: 'Talk-to' }] }),
  }).npcs();
  assert.equal(ready.names, 'ready');
  assert.deepEqual(ready.npcs[0], {
    index: 4,
    type: 7,
    tile: null,
    name: 'type 7',
    options: [{ number: 1, label: 'Talk-to' }],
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
    options: [],
  });
  const notReady = labelledPlayer(ground, {
    ready: () => false,
    itemName: () => assert.fail('must not look up'),
  }).groundItems();
  assert.equal(notReady.names, 'unavailable');
  assert.equal(notReady.items[0].name, null);
});

test('talkTo uses the option the client labels Talk-to and refuses an NPC without one', async () => {
  const calls = [];
  const base = Object.freeze({
    dialogue: () => ({ status: 'known', page: null }),
    interactNpc: async (target, option) => (calls.push([target, option]), { status: 'completed' }),
  });
  const wrapped = labelledPlayer(base, { ready: () => true });
  const outcome = await wrapped.talkTo(
    {
      index: 4,
      type: 7,
      options: [
        { number: 2, label: 'Attack' },
        { number: 3, label: 'Talk-to' },
      ],
    },
    new AbortController().signal,
  );
  assert.equal(outcome.status, 'completed');
  assert.deepEqual(calls, [[{ index: 4, type: 7 }, 3]]);
  const refused = await wrapped.talkTo(
    { index: 5, type: 8, options: [{ number: 1, label: 'Attack' }] },
    new AbortController().signal,
  );
  assert.equal(refused.reason, 'option-unavailable');
  assert.equal(refused.requestSent, false);
  assert.equal(calls.length, 1);
  assert.equal(
    labelledPlayer(Object.freeze({ dialogue: base.dialogue }), { ready: () => true }).talkTo,
    undefined,
  );
});

test('names the NPC speaking a dialogue page, only when definitions are loaded', () => {
  const page = { page: 1, speaker: { kind: 'npc', npcType: 7 }, lines: [] };
  const base = Object.freeze({ dialogue: () => ({ status: 'known', page }) });
  const named = labelledPlayer(base, {
    ready: () => true,
    npc: () => ({ name: 'Hans', options: [] }),
  });
  assert.equal(named.dialogue().page.speaker.name, 'Hans');
  const unnamed = labelledPlayer(base, { ready: () => false, npc: () => assert.fail('no lookup') });
  assert.equal(unnamed.dialogue().page.speaker.name, null);
  assert.equal(page.speaker.name, undefined);
});

test('nearby ground items gain client names and options; locations pass through', async () => {
  const { labelledPlayer } = await import('../../tools/headless-client/labelled-player.mjs');
  const location = { kind: 'location', id: 1, name: 'Tree', options: [], tile: {}, distance: 4 };
  const ground = { kind: 'ground-item', item: 526, count: 1, tile: {}, distance: 2, options: [] };
  const base = {
    groundItems: () => ({ status: 'known', items: [] }),
    npcs: () => ({ status: 'known', npcs: [] }),
    dialogue: () => ({ status: 'known' }),
    inventory: () => ({ backpack: { slots: [] }, worn: { slots: [] } }),
    nearbyObjects: () => ({ status: 'known', objects: [ground, location], sources: {} }),
  };
  const ready = labelledPlayer(base, {
    ready: () => true,
    itemName: () => 'Bones',
    groundOptions: () => [{ number: 3, label: 'Take' }],
  });
  const [named, tree] = ready.nearbyObjects().objects;
  assert.equal(named.name, 'Bones');
  assert.deepEqual(named.options, [{ number: 3, label: 'Take' }]);
  assert.deepEqual(tree, location);
  const pending = labelledPlayer(base, { ready: () => false, itemName: () => 'x' });
  assert.deepEqual(
    [pending.nearbyObjects().objects[0].name, pending.nearbyObjects().objects[0].options],
    [null, []],
  );
});
