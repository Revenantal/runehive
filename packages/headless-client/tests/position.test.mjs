import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PositionTracker } from '../src/state/position.ts';

/** Packs a small local-player update as high-order bits. */
function pack(parts) {
  const bits = parts.map(([value, size]) => value.toString(2).padStart(size, '0')).join('');
  const bytes = [];
  for (let i = 0; i < bits.length; i += 8)
    bytes.push(parseInt(bits.slice(i, i + 8).padEnd(8, '0'), 2));
  return Uint8Array.from(bytes);
}

const teleport = () =>
  pack([
    [1, 1],
    [3, 2],
    [0, 2],
    [50, 7],
    [40, 7],
    [0, 2],
  ]);
const region = Uint8Array.from([1, 150, 1, 151]);

test('requires region for position and preserves absolute tile across rebuilds', () => {
  const state = new PositionTracker();
  state.update(teleport());
  assert.deepEqual(state.snapshot(), { status: 'unknown' });
  state.rebuild(region);
  state.update(teleport());
  const initial = state.snapshot();
  assert.deepEqual(initial, { status: 'known', tile: { x: 3250, z: 3248, level: 0 } });
  state.rebuild(Uint8Array.from([1, 151, 1, 152]));
  assert.deepEqual(state.snapshot(), initial);
});

test('handles walking and invalidation without reviving stale position', () => {
  const state = new PositionTracker();
  state.rebuild(region);
  state.update(teleport());
  state.update(
    pack([
      [1, 1],
      [1, 2],
      [1, 3],
      [0, 1],
    ]),
  );
  assert.equal(state.snapshot().tile.z, 3249);
  state.invalidate();
  state.invalidate();
  state.update(
    pack([
      [1, 1],
      [1, 2],
      [1, 3],
      [0, 1],
    ]),
  );
  assert.deepEqual(state.snapshot(), { status: 'stale' });
});

test('truncated updates cannot partially mutate the prior position', () => {
  const state = new PositionTracker();
  state.rebuild(region);
  state.update(teleport());
  assert.throws(() => state.update(Uint8Array.from([0xe0])), /TRUNCATED_PLAYER_UPDATE/);
  assert.deepEqual(state.snapshot(), { status: 'stale' });
  assert.throws(() => state.rebuild(Uint8Array.from([1])), /INVALID_REGION_UPDATE/);
});
