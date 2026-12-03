import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCandidateScene } from '../src/navigation/candidate-scene.ts';

const origin = { x: 3200, z: 3200 };
const north = 2;
const west = 1;
const south = 8;
// A closed door (shape 0, rotation 1: a wall on its north edge) at world (3228, 3232).
const closed = { id: 5, x: 28, z: 32, level: 0, shape: 0, rotation: 1 };
const regions = [-1, 0, 1].flatMap((dx) =>
  [-1, 0, 1].map((dz) => ({
    dx,
    dz,
    flags: new Uint8Array(4 * 4096),
    placements: dx === 0 && dz === 0 ? [closed] : [],
  })),
);
const definitions = new Map([
  [5, { width: 1, length: 1, blockwalk: true, active: true }],
  [6, { width: 1, length: 1, blockwalk: true, active: true }],
]);
const assets = { origin, regions, definitions, labels: new Map(), maximumFootprint: 1 };
const resets = Array.from({ length: 7 }, (_, x) =>
  Array.from({ length: 7 }, (_, z) => ({
    kind: 'reset',
    zone: { x: 3224 + (x - 3) * 8, z: 3224 + (z - 3) * 8, level: 0 },
  })),
).flat();
const journal = (events) => ({
  status: 'available',
  origin: { x: 3184, z: 3184 },
  centerZone: { x: 3224, z: 3224 },
  level: 0,
  events: [...resets, { kind: 'player-update-boundary' }, ...events],
});
const edgeAt = (grid, x, z) => grid.edges[(x - origin.x) * 64 + (z - origin.z)];

test('a closed door is a wall on its north edge in the model', () => {
  const scene = buildCandidateScene(assets, journal([]), origin, 0);
  assert.equal(scene.status, 'candidate');
  assert.equal(edgeAt(scene.grid, 3228, 3232) & north, north);
  // The same wall is seen from the tile beyond it.
  assert.equal(edgeAt(scene.grid, 3228, 3233) & south, south);
});

test('an observed open door replaces the wall edge, so the north edge is passable', () => {
  // Opening swaps the door for a different location on the same wall layer, rotated west.
  const opened = {
    kind: 'location',
    change: { id: 6, x: 3228, z: 3232, level: 0, shape: 0, rotation: 0 },
  };
  const events = [opened, { kind: 'player-update-boundary' }];
  const scene = buildCandidateScene(assets, journal(events), origin, 0);
  assert.equal(scene.status, 'candidate');
  assert.equal(edgeAt(scene.grid, 3228, 3232) & north, 0, 'the north edge is open');
  assert.equal(edgeAt(scene.grid, 3228, 3232) & west, west, 'the wall moved to the west edge');
});

test('a change without a following boundary leaves the model unknown, not half-updated', () => {
  const opened = {
    kind: 'location',
    change: { id: 6, x: 3228, z: 3232, level: 0, shape: 0, rotation: 0 },
  };
  const scene = buildCandidateScene(assets, journal([opened]), origin, 0);
  assert.equal(scene.status, 'unknown');
});
