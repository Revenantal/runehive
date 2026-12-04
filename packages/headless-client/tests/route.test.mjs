import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findRoute } from '../src/navigation/route.ts';

/** Creates a synthetic collision grid. */
function grid() {
  return { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) };
}

test('finds an obstacle-free route and avoids blocked tiles', () => {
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

test('walks diagonally in open ground, so the route is as short as the ticks it takes', () => {
  const route = findRoute(grid(), { x: 1, z: 1 }, { x: 6, z: 4 });
  assert.equal(route.length, 5);
  assert.deepEqual(route.at(-1), { x: 6, z: 4 });
});

test('never cuts a corner: a blocked neighbour or a wall edge around it forbids the diagonal', () => {
  const blockedNeighbour = grid();
  blockedNeighbour.blocked[2 * 64 + 1] = 1;
  const around = findRoute(blockedNeighbour, { x: 1, z: 1 }, { x: 2, z: 2 });
  assert.ok(around.length > 1, 'a blocked horizontal neighbour forces a longer route');
  const walled = grid();
  walled.edges[2 * 64 + 1] = 2; // wall on the north edge of (2,1), between (2,1) and (2,2)
  const viaWall = findRoute(walled, { x: 1, z: 1 }, { x: 2, z: 2 });
  assert.ok(viaWall.length > 1, 'a wall edge on the corner forbids the diagonal');
  const open = findRoute(grid(), { x: 1, z: 1 }, { x: 2, z: 2 });
  assert.equal(open.length, 1);
});

test('a wall edge between the start and either neighbour also forbids the diagonal', () => {
  for (const [x, z, edge] of [
    [1, 1, 4],
    [1, 1, 2],
    [1, 2, 4],
    [2, 1, 2],
  ]) {
    const scene = grid();
    scene.edges[x * 64 + z] = edge;
    assert.ok(findRoute(scene, { x: 1, z: 1 }, { x: 2, z: 2 }).length > 1, `${x},${z},${edge}`);
  }
});
