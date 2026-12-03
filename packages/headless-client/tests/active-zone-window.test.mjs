import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeZoneWindow } from '../src/navigation/active-zone-window.ts';

const origin = { x: 3200, z: 3200 };
test('a central window has 49 distinct zones on the requested level', () => {
  const zones = activeZoneWindow(origin, { x: 3248, z: 3248 }, 2);
  assert.equal(zones.length, 49);
  assert.equal(new Set(zones.map(({ x, z }) => `${x},${z}`)).size, 49);
  assert.ok(zones.every((zone) => zone.level === 2));
});
test('a window at the build-area edge is clipped, not extended beyond it', () => {
  const zones = activeZoneWindow(origin, origin, 0);
  assert.equal(zones.length, 16);
  assert.ok(zones.every(({ x, z }) => x >= 3200 && z >= 3200));
  assert.equal(activeZoneWindow(origin, { x: 3296, z: 3296 }, 0).length, 16);
});
test('invalid coordinates, levels and centers are rejected', () => {
  for (const [base, center, level] of [
    [origin, { x: 3192, z: 3200 }, 0],
    [origin, { x: 3201, z: 3200 }, 0],
    [origin, origin, 4],
    [{ x: 16320, z: 3200 }, origin, 0],
  ])
    assert.throws(() => activeZoneWindow(base, center, level), /INVALID_ACTIVE_ZONE_WINDOW/);
});
