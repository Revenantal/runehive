import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCoveredCollisionGrid } from '../src/navigation/covered-collision-grid.ts';

const flags = () => new Uint8Array(4 * 4096);
const regions = () =>
  [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dz) => ({ dx, dz, flags: flags(), placements: [] })));
const definitions = new Map([[1, { width: 4, length: 2, blockwalk: true }]]);

test('includes a western neighbor footprint extending inside the center region', () => {
  const assets = regions();
  assets
    .find((r) => r.dx === -1 && r.dz === 0)
    .placements.push({ id: 1, x: 63, z: 20, level: 0, shape: 10, rotation: 0 });
  const grid = buildCoveredCollisionGrid(assets, definitions, 0);
  assert.equal(grid.blocked[2 * 64 + 20], 1);
  assert.equal(grid.blocked[3 * 64 + 20], 0);
});

test('includes rotated and link-below neighbor footprints', () => {
  const assets = regions();
  const south = assets.find((r) => r.dx === 0 && r.dz === -1);
  south.flags[4096 + 20 * 64 + 63] = 2;
  south.placements.push({ id: 1, x: 20, z: 63, level: 1, shape: 10, rotation: 1 });
  const grid = buildCoveredCollisionGrid(assets, definitions, 0);
  assert.equal(grid.blocked[20 * 64 + 2], 1);
  assert.equal(grid.blocked[20 * 64 + 3], 0);
});

test('rejects missing, duplicated and invalid neighboring region data', () => {
  const assets = regions();
  assert.throws(
    () => buildCoveredCollisionGrid(assets.slice(1), definitions, 0),
    /INCOMPLETE_NEIGHBOR_COVERAGE/,
  );
  assets[0] = assets[1];
  assert.throws(
    () => buildCoveredCollisionGrid(assets, definitions, 0),
    /DUPLICATE_NEIGHBOR_REGION/,
  );
  const unknown = regions();
  unknown[0].placements.push({ id: 2, x: 1, z: 1, level: 0, shape: 10, rotation: 0 });
  assert.throws(
    () => buildCoveredCollisionGrid(unknown, definitions, 0),
    /UNKNOWN_LOCATION_DEFINITION/,
  );
});
