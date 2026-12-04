import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planRoute, planTowards } from '../src/navigation/transition-planner.ts';

const side = 64;
const at = (x, z) => x * side + z;
const north = 2;
const south = 8;

/** A free 64 by 64 grid with a full east-west wall along the north edge of row z = 10. */
function walledGrid({ wallFrom = 1, wallTo = 62 } = {}) {
  const blocked = new Uint8Array(side * side);
  const edges = new Uint8Array(side * side);
  for (let i = 0; i < side; i++) {
    blocked[at(0, i)] = blocked[at(63, i)] = blocked[at(i, 0)] = blocked[at(i, 63)] = 1;
  }
  for (let x = wallFrom; x <= wallTo; x++) {
    edges[at(x, 10)] |= north;
    edges[at(x, 11)] |= south;
  }
  return { blocked, edges };
}
// A closed door on that wall at (20, 10), facing north (rotation 1).
const door = {
  id: 1530,
  tile: { x: 20, z: 10 },
  shape: 0,
  rotation: 1,
  attributableRotations: [1],
};

test('a free route needs no door', () => {
  const grid = walledGrid({ wallFrom: 1, wallTo: 30 });
  const plan = planRoute(grid, { x: 10, z: 5 }, [{ x: 10, z: 15 }], []);
  assert.equal(plan.status, 'route');
  assert.deepEqual(plan.doors, []);
});

test('a walled-off target is reached through the door, listed in order', () => {
  const grid = walledGrid();
  const none = planRoute(grid, { x: 10, z: 5 }, [{ x: 10, z: 15 }], []);
  assert.equal(none.status, 'none');
  const plan = planRoute(grid, { x: 10, z: 5 }, [{ x: 10, z: 15 }], [door]);
  assert.equal(plan.status, 'route');
  assert.deepEqual(plan.doors, [door]);
  assert.deepEqual(plan.crossings, [{ door, from: { x: 20, z: 10 }, to: { x: 20, z: 11 } }]);
  assert.deepEqual(plan.path.at(-1), { x: 10, z: 15 });
  assert.ok(
    plan.path.some((tile) => tile.x === 20 && tile.z === 10),
    'goes through the door tile',
  );
});

test('doors can be forbidden, and avoided tiles are not entered', () => {
  const grid = walledGrid();
  assert.equal(
    planRoute(grid, { x: 10, z: 5 }, [{ x: 10, z: 15 }], [door], { allowDoors: false }).status,
    'none',
  );
  const blockedDoorTile = planRoute(grid, { x: 10, z: 5 }, [{ x: 10, z: 15 }], [door], {
    avoid: [{ x: 20, z: 10 }],
  });
  assert.equal(blockedDoorTile.status, 'none');
});

test('a short free detour is preferred to a door, a long one is not', () => {
  const grid = walledGrid({ wallFrom: 1, wallTo: 30 });
  // The wall ends at x = 30. From x = 29 the way around is a few steps, cheaper than a door.
  const around = planRoute(
    grid,
    { x: 29, z: 5 },
    [{ x: 29, z: 15 }],
    [{ ...door, tile: { x: 29, z: 10 } }],
  );
  assert.equal(around.status, 'route');
  assert.deepEqual(around.doors, []);
  // From x = 10 going around (diagonals included) costs more than the door's extra cost.
  const far = planRoute(
    grid,
    { x: 10, z: 5 },
    [{ x: 10, z: 15 }],
    [{ ...door, tile: { x: 10, z: 10 } }],
  );
  assert.equal(far.doors.length, 1);
});

test('a plain wall that is not a door is never passed', () => {
  const grid = walledGrid();
  const other = {
    id: 7,
    tile: { x: 20, z: 10 },
    shape: 9,
    rotation: 1,
    attributableRotations: [1],
  };
  assert.equal(planRoute(grid, { x: 10, z: 5 }, [{ x: 10, z: 15 }], [other]).status, 'none');
});

test('invalid grids are rejected', () => {
  assert.throws(
    () =>
      planRoute(
        { blocked: new Uint8Array(10), edges: new Uint8Array(10) },
        { x: 1, z: 1 },
        [{ x: 2, z: 2 }],
        [],
      ),
    { message: 'INVALID_GRID' },
  );
});

test('invalid coordinates cannot alias a valid grid cell', () => {
  const grid = walledGrid();
  assert.throws(() => planRoute(grid, { x: 1, z: 64 }, [{ x: 2, z: 1 }], []), {
    message: 'INVALID_ROUTE_POINT',
  });
  assert.throws(() => planRoute(grid, { x: 1, z: 1 }, [{ x: -1, z: 64 }], []), {
    message: 'INVALID_ROUTE_POINT',
  });
});

test('a door without an attributable edge cannot bypass collision', () => {
  const grid = walledGrid();
  assert.equal(
    planRoute(grid, { x: 10, z: 5 }, [{ x: 10, z: 15 }], [{ ...door, attributableRotations: [] }])
      .status,
    'none',
  );
});

test('heads for the reachable tile nearest a far target, around a short wall', () => {
  const grid = walledGrid({ wallFrom: 10, wallTo: 40 });
  const plan = planTowards(grid, { x: 30, z: 5 }, { x: 30, z: 200 }, [], { allowDoors: false });
  assert.equal(plan.status, 'route');
  const end = plan.path.at(-1);
  assert.equal(end.z, 62);
  assert.ok(plan.path.some((tile) => tile.x < 10 || tile.x > 40));
});

test('a walled-off start makes no progress and returns none instead of wandering', () => {
  const grid = walledGrid();
  const plan = planTowards(grid, { x: 30, z: 5 }, { x: 30, z: 200 }, [], { allowDoors: false });
  assert.equal(plan.status, 'route');
  assert.ok(plan.path.at(-1).z <= 10, 'stays south of the wall and ends beside it');
  assert.equal(
    planTowards(grid, { x: 30, z: 10 }, { x: 30, z: 200 }, [], { allowDoors: false }).status,
    'none',
  );
});

test('far targets may use an observed door and reject invalid inputs', () => {
  const grid = walledGrid();
  const plan = planTowards(grid, { x: 20, z: 5 }, { x: 20, z: 200 }, [door]);
  assert.equal(plan.status, 'route');
  assert.equal(plan.crossings.length, 1);
  assert.throws(
    () => planTowards(grid, { x: 20, z: 5 }, { x: NaN, z: 1 }, []),
    /INVALID_ROUTE_POINT/,
  );
  assert.throws(
    () => planTowards(grid, { x: 99, z: 5 }, { x: 1, z: 1 }, []),
    /INVALID_ROUTE_POINT/,
  );
});

test('plans diagonally in the open, but never diagonally past a door edge or wall corner', () => {
  const open = walledGrid({ wallFrom: 40, wallTo: 41 });
  const diagonal = planRoute(open, { x: 5, z: 5 }, [{ x: 15, z: 15 }], []);
  assert.equal(diagonal.status, 'route');
  assert.equal(diagonal.path.length, 10);
  const wall = walledGrid();
  const through = planRoute(wall, { x: 19, z: 9 }, [{ x: 21, z: 11 }], [door]);
  assert.equal(through.status, 'route');
  assert.equal(through.crossings.length, 1);
  assert.ok(
    through.path.length >= 3,
    'the door crossing is a cardinal step, so it cannot be a corner cut',
  );
  const noDoor = planRoute(wall, { x: 19, z: 9 }, [{ x: 21, z: 11 }], [], { allowDoors: false });
  assert.equal(noDoor.status, 'none');
});

test('a far-target approach never ends beyond the requested reach', () => {
  const grid = walledGrid({ wallFrom: 40, wallTo: 41 });
  const plan = planTowards(grid, { x: 30, z: 5 }, { x: 30, z: 200 }, [], { reach: 10 });
  assert.equal(plan.status, 'route');
  assert.equal(plan.path.at(-1).z, 15);
});
