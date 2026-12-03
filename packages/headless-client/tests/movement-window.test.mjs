import assert from 'node:assert/strict';
import { test } from 'node:test';
import { movementWindowOrigin } from '../src/navigation/movement-window.ts';

const assets = { x: 3200, z: 3200 };

test('centers an 8-aligned window and covers a region seam beside the character', () => {
  assert.deepEqual(movementWindowOrigin(assets, { x: 3263, z: 3230 }), { x: 3224, z: 3192 });
  const window = movementWindowOrigin(assets, { x: 3263, z: 3230 });
  assert.ok(window.x <= 3263 - 8 && window.x + 63 >= 3263 + 8);
  assert.equal(window.x % 8, 0);
});

test('never places the position on the blocked window edge or outside loaded assets', () => {
  for (let x = 3137; x < 3327; x += 7)
    for (const z of [3137, 3200, 3326]) {
      const window = movementWindowOrigin(assets, { x, z });
      assert.ok(window);
      assert.ok(x - window.x >= 1 && x - window.x <= 62);
      assert.ok(window.x >= 3136 && window.x + 64 <= 3328);
    }
  assert.equal(movementWindowOrigin(assets, { x: 3328, z: 3200 }), null);
  assert.equal(movementWindowOrigin(assets, { x: 3136, z: 3200 }), null);
  assert.equal(movementWindowOrigin(assets, { x: 3135, z: 3200 }), null);
  assert.equal(movementWindowOrigin(assets, { x: 1.5, z: 3200 }), null);
});
