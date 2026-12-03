import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildWindowCollisionGrid } from '../src/navigation/window-collision-grid.ts';

const assetOrigin = { x: 3200, z: 3200 };
const windowOrigin = { x: 3232, z: 3200 };
const regions = () =>
  [-1, 0, 1].flatMap((dx) =>
    [-1, 0, 1].map((dz) => ({ dx, dz, flags: new Uint8Array(4 * 4096), placements: [] })),
  );
const at = (x, z) => x * 64 + z;

test('combines terrain, walls and footprints across a region seam', () => {
  const maps = regions();
  const west = maps.find((map) => map.dx === 0 && map.dz === 0);
  const east = maps.find((map) => map.dx === 1 && map.dz === 0);
  east.flags[at(0, 20)] = 1;
  east.placements.push({ id: 1, x: 0, z: 21, level: 0, shape: 0, rotation: 0 });
  west.placements.push({ id: 2, x: 63, z: 25, level: 0, shape: 10, rotation: 0 });
  const defs = new Map([
    [1, { width: 1, length: 1, blockwalk: true }],
    [2, { width: 3, length: 1, blockwalk: true }],
  ]);
  const grid = buildWindowCollisionGrid(maps, defs, assetOrigin, windowOrigin, 0);
  assert.equal(grid.blocked[at(32, 20)], 1);
  assert.equal(grid.edges[at(32, 21)] & 1, 1);
  assert.equal(grid.edges[at(31, 21)] & 4, 4);
  for (const x of [31, 32, 33]) assert.equal(grid.blocked[at(x, 25)], 1);
  assert.equal(grid.blocked[at(0, 22)], 1);
  assert.equal(grid.blocked[at(63, 22)], 1);
});

test('includes overlapping footprints anchored outside the shifted window', () => {
  const maps = regions();
  maps
    .find((map) => map.dx === 0 && map.dz === 0)
    .placements.push({ id: 3, x: 29, z: 30, level: 0, shape: 10, rotation: 0 });
  const grid = buildWindowCollisionGrid(
    maps,
    new Map([[3, { width: 5, length: 1, blockwalk: true }]]),
    assetOrigin,
    windowOrigin,
    0,
  );
  assert.equal(grid.blocked[at(1, 30)], 1);
  assert.equal(grid.blocked[at(2, 30)], 0);
});

test('uses bridge flags from the location anchor region', () => {
  const maps = regions();
  const east = maps.find((map) => map.dx === 1 && map.dz === 0);
  east.flags[4096 + at(0, 31)] = 2;
  east.placements.push({ id: 4, x: 0, z: 31, level: 1, shape: 10, rotation: 0 });
  const grid = buildWindowCollisionGrid(
    maps,
    new Map([[4, { width: 1, length: 1, blockwalk: true }]]),
    assetOrigin,
    windowOrigin,
    0,
  );
  assert.equal(grid.blocked[at(32, 31)], 1);
});

test('rejects missing maps, invalid windows and invalid off-window placements', () => {
  const maps = regions();
  assert.throws(() =>
    buildWindowCollisionGrid(maps.slice(1), new Map(), assetOrigin, windowOrigin, 0),
  );
  assert.throws(() =>
    buildWindowCollisionGrid(maps, new Map(), assetOrigin, { x: 3392, z: 3200 }, 0),
  );
  maps[0].placements.push({ id: 99, x: 3, z: 3, level: 0, shape: 10, rotation: 0 });
  assert.throws(() => buildWindowCollisionGrid(maps, new Map(), assetOrigin, windowOrigin, 0));
});
