import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NpcTracker } from '../src/state/npcs.ts';

/** Builds a bit-packed payload from [value, width] pairs, then appends raw bytes. */
function bits(...fields) {
  const tail = fields.filter((f) => f instanceof Uint8Array).flatMap((f) => [...f]);
  fields = fields.filter((f) => !(f instanceof Uint8Array));
  const out = [];
  for (const [value, width] of fields)
    for (let i = width - 1; i >= 0; i--) out.push((value >> i) & 1);
  while (out.length % 8) out.push(0);
  const bytes = [];
  for (let i = 0; i < out.length; i += 8)
    bytes.push(out.slice(i, i + 8).reduce((acc, bit) => (acc << 1) | bit, 0));
  return Uint8Array.from([...bytes, ...tail]);
}
const player = { x: 3200, z: 3200, level: 0 };
const add = (index, type, dx, dz, extended = 0) => [
  [index, 14],
  [type, 11],
  [dx & 31, 5],
  [dz & 31, 5],
  [0, 1],
  [extended, 1],
];
const end = [[16383, 14]];

test('is unknown, not empty, before any update and after a failure', () => {
  const tracker = new NpcTracker();
  assert.deepEqual(tracker.snapshot(), { status: 'unknown', npcs: [] });
  tracker.apply(bits([0, 8], ...add(5, 100, 1, -2), ...end), player);
  assert.equal(tracker.snapshot().status, 'known');
  tracker.apply(bits([9, 8]), player); // claims nine NPCs when one is visible
  assert.deepEqual(tracker.snapshot(), { status: 'unknown', npcs: [] });
});

test('adds NPCs at their offset from the character and tracks their steps and removal', () => {
  const tracker = new NpcTracker();
  tracker.apply(
    bits([0, 8], ...add(7, 3, 2, -1), ...add(2, 9, 0, 0, 1), ...end, Uint8Array.of(0x20, 0, 55)),
    player,
  );
  assert.deepEqual(tracker.snapshot().npcs, [
    { index: 2, type: 55, tile: { x: 3200, z: 3200, level: 0 } },
    { index: 7, type: 3, tile: { x: 3202, z: 3199, level: 0 } },
  ]);
  // The first listed NPC (index 7) takes two steps (1,1 then 1,0); the second is removed.
  tracker.apply(bits([2, 8], [1, 1], [2, 2], [2, 3], [4, 3], [0, 1], [1, 1], [3, 2]), player);
  assert.deepEqual(tracker.snapshot().npcs, [
    { index: 7, type: 3, tile: { x: 3204, z: 3200, level: 0 } },
  ]);
});

test('keeps an NPC with unknown tile when the character position was unknown', () => {
  const tracker = new NpcTracker();
  tracker.apply(bits([0, 8], ...add(1, 4, 1, 1), ...end), null);
  assert.equal(tracker.snapshot().npcs[0].tile, null);
});

test('marks the view stale on invalidation and returns copies', () => {
  const tracker = new NpcTracker();
  tracker.apply(bits([0, 8], ...add(1, 4, 1, 1), ...end), player);
  tracker.invalidate();
  const view = tracker.snapshot();
  assert.equal(view.status, 'stale');
  view.npcs.length = 0;
  assert.equal(tracker.snapshot().npcs.length, 1);
  assert.equal(new NpcTracker().snapshot().status, 'unknown');
});

test('reads every extended attribute in the client order and applies only a type change', () => {
  const tracker = new NpcTracker();
  // Mask 0xff: hitmark2(4) anim(3) face(2) say("hi\n") hitmark(4) type(2) spot(6) square(4)
  const extended = Uint8Array.of(
    0xff,
    1,
    2,
    3,
    4,
    5,
    6,
    7,
    8,
    9,
    104,
    105,
    10,
    1,
    2,
    3,
    4,
    0,
    77,
    1,
    2,
    3,
    4,
    5,
    6,
    7,
    8,
    9,
    10,
  );
  tracker.apply(bits([0, 8], ...add(3, 10, 0, 0, 1), ...end, extended), player);
  assert.deepEqual(
    tracker.snapshot().npcs.map((n) => n.type),
    [77],
  );
});

test('an extended section that is short or has leftovers makes the view unknown', () => {
  for (const tail of [Uint8Array.of(0x20, 0), Uint8Array.of(0x00, 9)]) {
    const tracker = new NpcTracker();
    tracker.apply(bits([0, 8], ...add(3, 10, 0, 0, 1), ...end, tail), player);
    assert.equal(tracker.snapshot().status, 'unknown');
  }
});
