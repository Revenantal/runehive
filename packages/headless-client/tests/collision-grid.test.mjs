import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCollisionGrid } from '../src/navigation/collision-grid.ts';

const flags = new Uint8Array(4 * 4096);
const placement = { id: 1, x: 20, z: 20, level: 0, rotation: 0, shape: 0 };
const definitions = new Map([[1, { width: 2, length: 1, blockwalk: true }]]);

test('marks outer boundaries and both sides of a straight wall', () => {
  const grid = buildCollisionGrid(flags, [placement], definitions, 0);
  assert.equal(grid.blocked[0], 1);
  assert.equal(grid.edges[20 * 64 + 20] & 1, 1);
  assert.equal(grid.edges[19 * 64 + 20] & 4, 4);
});

test('marks rotated object footprints and handles inactive decorations', () => {
  const rotated = { ...placement, rotation: 1, shape: 10 };
  const grid = buildCollisionGrid(flags, [rotated], definitions, 0);
  assert.equal(grid.blocked[20 * 64 + 20], 1);
  assert.equal(grid.blocked[20 * 64 + 21], 1);
  const decoration = { ...placement, shape: 22 };
  assert.throws(
    () => buildCollisionGrid(flags, [decoration], definitions, 0),
    /UNKNOWN_LOCATION_DEFINITION/,
  );
  const inactive = new Map([[1, { ...definitions.get(1), active: false }]]);
  assert.equal(buildCollisionGrid(flags, [decoration], inactive, 0).blocked[20 * 64 + 20], 0);
});

test('rejects invalid placements, definitions and terrain inputs', () => {
  assert.throws(
    () => buildCollisionGrid(flags, [placement], new Map(), 0),
    /UNKNOWN_LOCATION_DEFINITION/,
  );
  assert.throws(
    () => buildCollisionGrid(flags, [{ ...placement, rotation: 4 }], definitions, 0),
    /INVALID_PLACEMENT/,
  );
  assert.throws(
    () => buildCollisionGrid(new Uint8Array(1), [], definitions, 0),
    /INVALID_TERRAIN_FLAGS/,
  );
});
