import assert from 'node:assert/strict';
import { test } from 'node:test';
import { zoneBoundedGrid } from '../src/navigation/zone-bounded-grid.ts';

const origin = { x: 3200, z: 3200 };
const start = { x: 3207, z: 3204, level: 0 };
const makeGrid = () => ({ blocked: new Uint8Array(4096), edges: new Uint8Array(4096) });
const at = (x, z) => (x - origin.x) * 64 + z - origin.z;

test('within-zone walks cannot leave the current zone as a shortcut', () => {
  const grid = makeGrid();
  const result = zoneBoundedGrid(grid, origin, start, { x: 3201, z: 3202, level: 0 });
  assert.equal(result.blocked[at(3200, 3200)], 0);
  assert.equal(result.blocked[at(3208, 3204)], 1);
  assert.equal(grid.blocked[at(3208, 3204)], 0);
});

test('an adjacent crossing exposes only the target and preserves existing collision', () => {
  const grid = makeGrid();
  const target = { x: 3208, z: 3204, level: 0 };
  grid.blocked[at(target.x, target.z)] = 1;
  grid.edges[at(start.x, start.z)] = 4;
  const result = zoneBoundedGrid(grid, origin, start, target);
  assert.equal(result.blocked[at(3208, 3204)], 1);
  assert.equal(result.blocked[at(3208, 3205)], 1);
  assert.equal(result.edges[at(start.x, start.z)], 4);
  grid.blocked[at(target.x, target.z)] = 0;
  assert.equal(zoneBoundedGrid(grid, origin, start, target).blocked[at(3208, 3204)], 0);
});

test('farther or diagonal crossing requests fail closed', () => {
  assert.equal(zoneBoundedGrid(makeGrid(), origin, start, { x: 3209, z: 3204, level: 0 }), null);
  assert.equal(zoneBoundedGrid(makeGrid(), origin, start, { x: 3208, z: 3205, level: 0 }), null);
  assert.equal(zoneBoundedGrid(makeGrid(), origin, start, { x: 3208, z: 3204, level: 1 }), null);
});
