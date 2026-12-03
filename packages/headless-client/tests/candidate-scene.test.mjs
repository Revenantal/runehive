import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCandidateScene } from '../src/navigation/candidate-scene.ts';

const regions = () =>
  [-1, 0, 1].flatMap((dx) =>
    [-1, 0, 1].map((dz) => ({ dx, dz, flags: new Uint8Array(4 * 4096), placements: [] })),
  );
const origin = { x: 3200, z: 3200 };
const zoneEvents = () =>
  [0, 8, 16, 24, 32].flatMap((x) =>
    [0, 8, 16, 24, 32].map((z) => ({
      kind: 'reset',
      zone: { x: 3200 + x, z: 3200 + z, level: 0 },
    })),
  );
function fixture() {
  const all = regions();
  all
    .find((region) => region.dx === 0 && region.dz === 0)
    .placements.push({ id: 1, x: 10, z: 10, level: 0, shape: 10, rotation: 0 });
  return {
    origin,
    regions: all,
    definitions: new Map([[1, { width: 1, length: 1, blockwalk: true }]]),
    maximumFootprint: 1,
  };
}

test('overlays observed removal and masks unobserved zones without attesting movement safety', () => {
  const journal = {
    status: 'available',
    origin: { x: 3184, z: 3184 },
    centerZone: { x: 3208, z: 3208 },
    level: 0,
    events: [
      ...zoneEvents(),
      {
        kind: 'location',
        change: { id: null, x: 3210, z: 3210, level: 0, shape: 10, rotation: 0 },
      },
      { kind: 'player-update-boundary' },
    ],
  };
  const result = buildCandidateScene(fixture(), journal, origin, 0);
  assert.equal(result.status, 'candidate');
  assert.equal(result.grid.blocked[10 * 64 + 10], 0);
  assert.equal(result.grid.blocked[50 * 64 + 50], 1);
  assert.equal(result.grid.blocked[18 * 64 + 10], 1);
});

test('fails closed on incomplete journal, absent boundary, unknown definitions or wrong level', () => {
  const journal = {
    status: 'available',
    origin: { x: 3184, z: 3184 },
    centerZone: { x: 3208, z: 3208 },
    level: 0,
    events: zoneEvents(),
  };
  assert.equal(
    buildCandidateScene(fixture(), { status: 'stale' }, origin, 0).reason,
    'journal-unavailable',
  );
  assert.equal(buildCandidateScene(fixture(), journal, origin, 0).reason, 'coverage-incomplete');
  journal.events.push({ kind: 'player-update-boundary' });
  assert.equal(buildCandidateScene(fixture(), journal, origin, 1).reason, 'invalid');
  const missing = fixture();
  missing.definitions.clear();
  assert.equal(buildCandidateScene(missing, journal, origin, 0).reason, 'invalid');
});

test('hypothetical observed door removal preserves an overlapping wall edge', async () => {
  const { buildCandidateWithoutLocation } = await import('../src/navigation/candidate-scene.ts');
  const { attributableDoorRotations } = await import('../src/navigation/door-edge-attribution.ts');
  const assets = fixture();
  const region = assets.regions.find((entry) => entry.dx === 0 && entry.dz === 0);
  const door = { id: 2, x: 10, z: 10, level: 0, shape: 0, rotation: 1 };
  region.placements.push(door);
  assets.definitions.set(2, { width: 1, length: 1, blockwalk: true });
  const journal = {
    status: 'available',
    origin: { x: 3184, z: 3184 },
    centerZone: { x: 3208, z: 3208 },
    level: 0,
    events: [...zoneEvents(), { kind: 'player-update-boundary' }],
  };
  const absoluteDoor = { ...door, x: 3210, z: 3210 };
  let before = buildCandidateScene(assets, journal, origin, 0);
  let after = buildCandidateWithoutLocation(assets, journal, origin, 0, absoluteDoor);
  assert.equal(before.status, 'candidate');
  assert.equal(after.status, 'candidate');
  assert.deepEqual(attributableDoorRotations(before.grid, after.grid, { x: 10, z: 10 }, 0, 1), [1]);
  region.placements.push({ ...door, id: 3, z: 11, rotation: 3 });
  assets.definitions.set(3, { width: 1, length: 1, blockwalk: true });
  before = buildCandidateScene(assets, journal, origin, 0);
  after = buildCandidateWithoutLocation(assets, journal, origin, 0, absoluteDoor);
  assert.equal(before.status, 'candidate');
  assert.equal(after.status, 'candidate');
  assert.deepEqual(attributableDoorRotations(before.grid, after.grid, { x: 10, z: 10 }, 0, 1), []);
  assert.equal(
    buildCandidateWithoutLocation(assets, journal, origin, 0, { ...absoluteDoor, id: 999 }).status,
    'unknown',
  );
});
