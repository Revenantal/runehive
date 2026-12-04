import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasClearInteractionEdge } from '../src/navigation/interaction-reach.ts';

const tile = { x: 20, z: 20 };
const cases = [
  { to: { x: 21, z: 20 }, edge: 4, opposite: 1 },
  { to: { x: 19, z: 20 }, edge: 1, opposite: 4 },
  { to: { x: 20, z: 21 }, edge: 2, opposite: 8 },
  { to: { x: 20, z: 19 }, edge: 8, opposite: 2 },
];

test('requires both sides of each cardinal interaction edge to be clear', () => {
  for (const { to, edge, opposite } of cases) {
    const grid = { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) };
    assert.equal(hasClearInteractionEdge(grid, tile, to), true);
    grid.edges[tile.x * 64 + tile.z] = edge;
    assert.equal(hasClearInteractionEdge(grid, tile, to), false);
    grid.edges[tile.x * 64 + tile.z] = 0;
    grid.edges[to.x * 64 + to.z] = opposite;
    assert.equal(hasClearInteractionEdge(grid, tile, to), false);
  }
});

test('rejects invalid, diagonal and out-of-window edges', () => {
  const grid = { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) };
  assert.equal(hasClearInteractionEdge(grid, tile, { x: 21, z: 21 }), false);
  assert.equal(hasClearInteractionEdge(grid, tile, tile), false);
  assert.equal(hasClearInteractionEdge(grid, { x: 0, z: 1 }, { x: -1, z: 1 }), false);
  assert.equal(
    hasClearInteractionEdge({ ...grid, edges: new Uint8Array(1) }, tile, cases[0].to),
    false,
  );
});
