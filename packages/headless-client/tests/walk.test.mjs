import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compressRoute, encodeWalk } from '../src/protocol/walk.ts';

const start = { x: 3200, z: 3200, level: 0 };

test('compresses a unit-step route into straight and diagonal runs', () => {
  assert.deepEqual(
    compressRoute({ x: 1, z: 1 }, [
      { x: 2, z: 1 },
      { x: 3, z: 1 },
      { x: 3, z: 2 },
    ]),
    [
      { x: 3, z: 1 },
      { x: 3, z: 2 },
    ],
  );
  assert.deepEqual(
    compressRoute({ x: 1, z: 1 }, [
      { x: 2, z: 2 },
      { x: 3, z: 3 },
      { x: 4, z: 3 },
      { x: 5, z: 3 },
    ]),
    [
      { x: 3, z: 3 },
      { x: 5, z: 3 },
    ],
  );
  assert.throws(() => compressRoute({ x: 1, z: 1 }, [{ x: 3, z: 2 }]), /ROUTE_STEP_NOT_UNIT/);
  assert.throws(() => compressRoute({ x: 1, z: 1 }, [{ x: 1, z: 1 }]), /ROUTE_STEP_NOT_UNIT/);
});

test('encodes one bounded walk using signed offsets', () => {
  const packet = encodeWalk({ nextInt: 0 }, start, [{ x: 3199, z: 3202, level: 0 }]);
  assert.deepEqual([...packet], [207, 7, 0, 12, 128, 12, 128, 255, 2]);
});

test('rejects invalid input before consuming the outgoing cipher', () => {
  let calls = 0;
  const cipher = {
    get nextInt() {
      calls++;
      return 0;
    },
  };
  for (const waypoints of [
    [],
    [{ ...start, level: 1 }],
    [{ ...start, x: start.x + 128 }],
    Array(25).fill(start),
  ]) {
    assert.throws(() => encodeWalk(cipher, start, waypoints));
  }
  assert.equal(calls, 0);
});
