import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ZoneProjection } from '../src/navigation/zone-projection.ts';

const a = { x: 3200, z: 3200, level: 0 };
const b = { x: 3208, z: 3200, level: 0 };
const wall = { x: 3201, z: 3201, level: 0, shape: 0, rotation: 0, id: 1 };
const scenery = { ...wall, shape: 10, id: 2 };
const extra = { ...wall, x: 3209, id: 3 };

test('requires every full refresh and an explicit boundary before showing a projection', () => {
  const projection = new ZoneProjection([wall, scenery, extra], [a, b]);
  assert.equal(projection.snapshot(), null);
  projection.reset(a);
  projection.confirmBoundary();
  assert.equal(projection.snapshot(), null);
  projection.reset(b);
  assert.equal(projection.snapshot(), null);
  projection.confirmBoundary();
  assert.equal(projection.snapshot().length, 3);
});

test('replaces and deletes only the addressed scene layer and resets one zone to baseline', () => {
  const projection = new ZoneProjection([wall, scenery, extra], [a, b]);
  projection.reset(a);
  projection.reset(b);
  projection.apply({ ...scenery, shape: 11, id: 4 });
  projection.apply({ ...wall, id: null });
  assert.equal(projection.snapshot(), null);
  projection.confirmBoundary();
  assert.deepEqual(
    projection
      .snapshot()
      .map((loc) => loc.id)
      .sort(),
    [3, 4],
  );
  projection.reset(a);
  projection.confirmBoundary();
  assert.deepEqual(
    projection
      .snapshot()
      .map((loc) => loc.id)
      .sort(),
    [1, 2, 3],
  );
  const copy = projection.snapshot();
  copy[0].id = 99;
  assert.ok(projection.snapshot().every((loc) => loc.id !== 99));
});

test('rejects ambiguous baseline, malformed changes and updates before refresh', () => {
  assert.throws(
    () => new ZoneProjection([wall, { ...wall, shape: 2 }], [a]),
    /AMBIGUOUS_LOCATION_LAYER/,
  );
  assert.throws(() => new ZoneProjection([extra], [a]), /LOCATION_OUTSIDE_COVERAGE/);
  const missing = new ZoneProjection([wall], [a]);
  assert.throws(() => missing.apply({ ...wall, id: null }), /ZONE_NOT_REFRESHED/);
  assert.equal(missing.snapshot(), null);
  assert.throws(() => missing.reset(a), /PROJECTION_INVALID/);
  const malformed = new ZoneProjection([wall], [a]);
  malformed.reset(a);
  assert.throws(() => malformed.apply({ ...wall, shape: 23 }), /INVALID_LOCATION_CHANGE/);
  assert.equal(malformed.snapshot(), null);
});

test('invalidation survives boundaries and resets', () => {
  const projection = new ZoneProjection([wall], [a]);
  projection.reset(a);
  projection.confirmBoundary();
  projection.invalidate();
  assert.equal(projection.snapshot(), null);
  assert.throws(() => projection.confirmBoundary(), /PROJECTION_INVALID/);
  assert.throws(() => projection.reset(a), /PROJECTION_INVALID/);
});
