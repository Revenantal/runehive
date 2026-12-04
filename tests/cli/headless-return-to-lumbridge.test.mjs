import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  run,
  waypoints,
} from '../../tools/headless-client/scripts/navigation/return-to-lumbridge.mjs';

/** A fake player that follows each navigateTo to its target unless told otherwise. */
function fake(start, behave) {
  let tile = { ...start };
  const targets = [];
  return {
    targets,
    position: () => ({ status: 'known', tile }),
    navigateTo: async (target) => {
      targets.push(target);
      return behave(target, (next) => (tile = { ...next }), tile);
    },
  };
}
const signal = () => new AbortController().signal;

test('walks straight home when the engine reaches every target', async () => {
  const player = fake({ x: 3179, z: 3344, level: 0 }, async (target, move) => {
    move(target);
    return { status: 'completed', reason: 'arrival-observed' };
  });
  const result = await run(player, signal());
  assert.match(result.message, /Back at Lumbridge/);
  assert.equal(result.status, undefined);
  assert.deepEqual(player.targets, [{ x: 3222, z: 3221, level: 0 }]);
});

test('tries another bearing after a hand-back and continues from the new place', async () => {
  const player = fake({ x: 3200, z: 3300, level: 0 }, async (target, move, tile) => {
    if (target.x === 3222 && tile.x === 3200)
      return { status: 'unknown', reason: 'no-route-in-observed-scene' };
    move(target);
    return { status: 'completed', reason: 'arrival-observed' };
  });
  const result = await run(player, signal());
  assert.match(result.message, /Back at Lumbridge/);
  assert.ok(player.targets.length >= 3);
});

test('stops at an uncertain outcome instead of trying another waypoint', async () => {
  const player = fake({ x: 3179, z: 3344, level: 0 }, async () => ({
    status: 'unknown',
    reason: 'deadline-or-cancellation',
  }));
  const result = await run(player, signal());
  assert.equal(result.status, 'warning');
  assert.match(result.message, /Stopped at 3179,3344/);
  assert.equal(player.targets.length, 1);
});

test('reports being stuck when every waypoint is handed back, and refuses another level', async () => {
  const stuck = fake({ x: 3179, z: 3344, level: 0 }, async () => ({
    status: 'unknown',
    reason: 'no-route-in-observed-scene',
  }));
  assert.match((await run(stuck, signal())).message, /Stuck at 3179,3344/);
  const upstairs = fake({ x: 3179, z: 3344, level: 1 }, async () =>
    assert.fail('must not navigate'),
  );
  assert.match((await run(upstairs, signal())).message, /another level/);
});

test('waypoints never revisit a known place and stay inside the world', () => {
  const visited = new Map([['533,556', 1]]);
  const list = waypoints({ x: 3200, z: 3340, level: 0 }, { x: 3222, z: 3221, level: 0 }, visited);
  assert.deepEqual(list[0], { x: 3222, z: 3221, level: 0 });
  assert.ok(list.length > 4);
  assert.ok(
    list.slice(1).every((t) => `${Math.floor(t.x / 6)},${Math.floor(t.z / 6)}` !== '533,556'),
  );
  assert.ok(
    waypoints({ x: 2, z: 2, level: 0 }, { x: 0, z: 0, level: 0 }, new Map()).every(
      (t) => t.x >= 0 && t.z >= 0,
    ),
  );
});
