import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  describeLocations,
  explainReach,
  renderScene,
} from '../../tools/headless-client/scene-dump.mjs';

const side = 64;
const origin = { x: 3200, z: 3200 };

/** A free grid with optional blocked tiles and wall edges, indexed like the real model. */
function grid({ blocked = [], edges = {} } = {}) {
  return {
    blocked: Uint8Array.from({ length: side * side }, (_, i) => (blocked.includes(i) ? 1 : 0)),
    edges: Uint8Array.from({ length: side * side }, (_, i) => edges[i] ?? 0),
  };
}
const at = (x, z) => x * side + z;

test('renders the character, blocked tiles, marks and wall edges with north at the top', () => {
  const model = grid({
    blocked: [at(12, 10)],
    // A wall on the north edge of (10, 10), so it also separates (10, 11) from below.
    edges: { [at(10, 10)]: 2 },
  });
  const text = renderScene({
    grid: model,
    origin,
    center: { x: 3210, z: 3210 },
    radius: 2,
    marks: [{ x: 3211, z: 3209, char: 'I' }],
    doors: [{ x: 3208, z: 3210 }],
  });
  const rows = text.split('\n');
  assert.match(rows[0], /^ 3212/);
  assert.ok(text.includes('@'));
  assert.ok(text.includes('#'), 'a blocked tile is drawn');
  assert.ok(text.includes('I'), 'a mark is drawn');
  assert.ok(text.includes('D'), 'a door location is drawn');
  const between = rows.find((row) => row.trim().startsWith('-'));
  assert.ok(between, 'a wall edge between two rows is drawn');
});

test('explains why a target is or is not reached', () => {
  // The target (10, 10) is blocked, like an item on a table; its south neighbour has a wall.
  const model = grid({ blocked: [at(10, 10)], edges: { [at(10, 9)]: 2 } });
  const lines = explainReach({
    grid: model,
    origin,
    from: { x: 3205, z: 3205 },
    target: { x: 3210, z: 3210 },
  });
  const text = lines.join('\n');
  assert.match(text, /BLOCKED/);
  assert.match(text, /south neighbour.*WALL between it and the target/);
  assert.match(text, /west neighbour.*server would count the target as reached/);
  assert.match(text, /exact route from the start: none/);
});

test('lists only named or interactive placements inside the window', () => {
  const assets = {
    origin,
    regions: [
      {
        dx: 0,
        dz: 0,
        placements: [
          { id: 1, x: 8, z: 11, level: 0, shape: 0, rotation: 1 },
          { id: 2, x: 9, z: 9, level: 0, shape: 10, rotation: 0 },
          { id: 1, x: 40, z: 40, level: 0, shape: 0, rotation: 1 },
        ],
      },
    ],
    labels: new Map([
      [1, { name: 'Door', options: ['Open', null, null, null, null] }],
      [2, { name: null, options: [null, null, null, null, null] }],
    ]),
    definitions: new Map([[1, { blockwalk: true }]]),
  };
  const rows = describeLocations({ assets, level: 0, center: { x: 3208, z: 3210 }, radius: 5 });
  assert.deepEqual(
    rows.map((row) => [row.name, row.x, row.z, row.shape, row.blockwalk]),
    [['Door', 3208, 3211, 0, true]],
  );
});
