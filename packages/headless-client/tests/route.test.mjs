import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findRoute } from '../src/navigation/route.ts';

/** Creates a synthetic collision grid. */
function grid() {
  return { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) };
}

test('finds an obstacle-free cardinal route and avoids blocked tiles', () => {
  const scene = grid();
  scene.blocked[2 * 64 + 1] = 1;
  const route = findRoute(scene, { x: 1, z: 1 }, { x: 3, z: 1 });
  assert.deepEqual(route.at(-1), { x: 3, z: 1 });
  assert.ok(route.every((tile) => !(tile.x === 2 && tile.z === 1)));
});

test('honors both sides of a shared wall and returns null for unknown reachability', () => {
  const scene = grid();
  scene.edges[1 * 64 + 1] = 4;
  scene.blocked[1 * 64 + 0] = 1;
  scene.blocked[1 * 64 + 2] = 1;
  scene.blocked[0 * 64 + 1] = 1;
  assert.equal(findRoute(scene, { x: 1, z: 1 }, { x: 2, z: 1 }), null);
  scene.edges[1 * 64 + 1] = 0;
  scene.edges[2 * 64 + 1] = 1;
  assert.equal(findRoute(scene, { x: 1, z: 1 }, { x: 2, z: 1 }), null);
});

test('rejects malformed grids and out-of-region positions', () => {
  assert.throws(
    () =>
      findRoute(
        { blocked: new Uint8Array(1), edges: new Uint8Array(1) },
        { x: 0, z: 0 },
        { x: 1, z: 1 },
      ),
    /INVALID_COLLISION_GRID/,
  );
  assert.throws(() => findRoute(grid(), { x: -1, z: 0 }, { x: 1, z: 1 }), /INVALID_ROUTE_POINT/);
});
