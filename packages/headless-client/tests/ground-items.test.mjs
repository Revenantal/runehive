import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GroundItemTracker } from '../src/state/ground-items.ts';

const at = (x, z, level = 0) => ({ status: 'known', tile: { x, z, level } });
const packet = (name, bytes) => ({ name, payload: Uint8Array.from(bytes) });
// Build area origin (3150, 3150): REBUILD_NORMAL zone coordinates are (origin + 48) / 8.
const rebuild = packet('REBUILD_NORMAL', [0x01, 0x92, 0x01, 0x92]);
const origin = { x: 0x192 * 8 - 48, z: 0x192 * 8 - 48 };
const here = at(origin.x + 52, origin.z + 52); // local (52, 52) is the middle of the build area
const full = (lx, lz) => packet('UPDATE_ZONE_FULL_FOLLOWS', [lx, lz]);
const partial = (lx, lz) => packet('UPDATE_ZONE_PARTIAL_FOLLOWS', [lx, lz]);
const pos = (dx, dz) => (dx << 4) | dz;
const add = (dx, dz, item, count) =>
  packet('OBJ_ADD', [pos(dx, dz), item >> 8, item & 255, count >> 8, count & 255]);
const del = (dx, dz, item) => packet('OBJ_DEL', [pos(dx, dz), item >> 8, item & 255]);
const change = (dx, dz, item, before, after) =>
  packet('OBJ_COUNT', [
    pos(dx, dz),
    item >> 8,
    item & 255,
    before >> 8,
    before & 255,
    after >> 8,
    after & 255,
  ]);
const reveal = (dx, dz, item, count, pid) =>
  packet('OBJ_REVEAL', [
    pos(dx, dz),
    item >> 8,
    item & 255,
    count >> 8,
    count & 255,
    pid >> 8,
    pid & 255,
  ]);

function started(position = here) {
  const tracker = new GroundItemTracker();
  for (const p of [rebuild, packet('UPDATE_PID', [0, 7, 0])]) tracker.apply(p, position);
  return tracker;
}
const items = (tracker, position = here) =>
  tracker
    .snapshot(position)
    .items.map((i) => [i.item, i.count, i.tile.x - origin.x, i.tile.z - origin.z]);

test('is unknown before a build area and says nothing about emptiness', () => {
  assert.deepEqual(new GroundItemTracker().snapshot(here), { status: 'unknown', items: [] });
  assert.deepEqual(started().snapshot(here), { status: 'known', items: [] });
});

test('adds, changes and removes items in a fully synced zone', () => {
  const t = started();
  t.apply(full(48, 48), here);
  t.apply(add(2, 3, 1511, 1), here);
  t.apply(add(2, 3, 995, 40), here);
  assert.deepEqual(items(t), [
    [995, 40, 50, 51],
    [1511, 1, 50, 51],
  ]);
  t.apply(change(2, 3, 995, 40, 55), here);
  t.apply(change(2, 3, 995, 99, 1), here); // does not match the stack: ignored, as the client does
  t.apply(del(2, 3, 1511), here);
  t.apply(del(2, 3, 12), here); // not present: ignored
  assert.deepEqual(items(t), [[995, 55, 50, 51]]);
});

test('reads items inside an enclosed zone update and uses the cursor for bare ones', () => {
  const t = started();
  t.apply(full(48, 48), here);
  t.apply(packet('UPDATE_ZONE_PARTIAL_ENCLOSED', [48, 48, 81, pos(1, 1), 0, 9, 0, 2]), here);
  t.apply(partial(48, 48), here);
  t.apply(add(4, 4, 8, 1), here);
  assert.deepEqual(items(t), [
    [9, 2, 49, 49],
    [8, 1, 52, 52],
  ]);
});

test('a full zone update replaces that zone only', () => {
  const t = started();
  t.apply(full(48, 48), here);
  t.apply(add(0, 0, 5, 1), here);
  t.apply(full(56, 48), here);
  t.apply(add(0, 0, 6, 1), here);
  t.apply(full(48, 48), here);
  assert.deepEqual(items(t), [[6, 1, 56, 48]]);
});

test("ignores a reveal of the character's own item and shows another player's", () => {
  const t = started();
  t.apply(full(48, 48), here);
  t.apply(reveal(1, 1, 3, 1, 7), here);
  t.apply(reveal(2, 2, 4, 1, 8), here);
  assert.deepEqual(items(t), [[4, 1, 50, 50]]);
});

test('hides zones outside the synced window and forgets them when they leave it', () => {
  const t = started();
  t.apply(full(0, 0), here); // zone far from the character
  t.apply(add(0, 0, 5, 1), here);
  assert.deepEqual(items(t), []);
  t.apply(full(48, 48), here);
  t.apply(add(0, 0, 6, 1), here);
  assert.equal(items(t).length, 1);
  const away = at(origin.x + 100, origin.z + 100);
  t.apply(packet('PLAYER_INFO', [0]), away);
  assert.deepEqual(items(t, away), []);
  t.apply(packet('PLAYER_INFO', [0]), here);
  assert.deepEqual(items(t), []); // forgotten until the server sends a full update again
  t.apply(full(48, 48), here);
  assert.deepEqual(items(t), []);
});

test('a new build area clears everything, and a bad update makes the view unknown', () => {
  const t = started();
  t.apply(full(48, 48), here);
  t.apply(add(0, 0, 6, 1), here);
  t.apply(rebuild, here);
  assert.deepEqual(items(t), []);
  t.apply(packet('UPDATE_ZONE_FULL_FOLLOWS', [200, 0]), here);
  assert.deepEqual(t.snapshot(here), { status: 'unknown', items: [] });
});

test('is stale after invalidation and returns copies', () => {
  const t = started();
  t.apply(full(48, 48), here);
  t.apply(add(0, 0, 6, 1), here);
  t.invalidate();
  const view = t.snapshot(here);
  assert.equal(view.status, 'stale');
  view.items[0].tile.x = 0;
  assert.equal(t.snapshot(here).items[0].tile.x, origin.x + 48);
});
