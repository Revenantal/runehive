import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCandidateScene } from '../src/navigation/candidate-scene.ts';
import { planObservedDoorRoute } from '../src/navigation/observed-door-route.ts';

function fixture() {
  const origin = { x: 3200, z: 3200 };
  const regions = [-1, 0, 1].flatMap((dx) =>
    [-1, 0, 1].map((dz) => ({ dx, dz, flags: new Uint8Array(4 * 4096), placements: [] })),
  );
  const region = regions.find((region) => region.dx === 0 && region.dz === 0);
  for (let x = 24; x <= 31; x++)
    region.placements.push({ id: x === 27 ? 2 : 1, x, z: 27, level: 0, shape: 0, rotation: 1 });
  const definitions = new Map(
    [1, 2, 3].map((id) => [id, { width: 1, length: 1, blockwalk: true }]),
  );
  const assets = {
    origin,
    regions,
    definitions,
    labels: new Map([[2, { name: 'Door', options: ['Open'] }]]),
    maximumFootprint: 1,
  };
  const centerZone = { x: 3224, z: 3224 };
  const events = [];
  for (let x = -3; x <= 3; x++)
    for (let z = -3; z <= 3; z++)
      events.push({
        kind: 'reset',
        zone: { x: centerZone.x + 8 * x, z: centerZone.z + 8 * z, level: 0 },
      });
  events.push({ kind: 'player-update-boundary' });
  const journal = {
    status: 'available',
    origin: { x: 3200, z: 3200 },
    centerZone,
    level: 0,
    events,
  };
  const candidate = buildCandidateScene(assets, journal, origin, 0);
  assert.equal(candidate.status, 'candidate');
  let current = true;
  const scene = { origin, level: 0, grid: candidate.grid, ticket: { isCurrent: () => current } };
  return {
    assets,
    journal,
    region,
    scene,
    stale: () => {
      current = false;
    },
  };
}
const start = { x: 3225, z: 3226, level: 0 };
const target = { x: 3225, z: 3229, level: 0 };

test('plans through an observed openable wall and returns the offered option', () => {
  const { assets, journal, scene } = fixture();
  const result = planObservedDoorRoute(assets, journal, scene, start, target);
  assert.equal(result.status, 'planned');
  assert.equal(result.route.status, 'route');
  assert.equal(result.route.crossings.length, 1);
  assert.equal(result.options.get(result.route.crossings[0].door), 1);
});

test('overlapping wall, missing option and unobserved destination are not bypassed', () => {
  const { assets, journal, scene, region } = fixture();
  region.placements.push({ id: 3, x: 27, z: 28, level: 0, shape: 0, rotation: 3 });
  scene.grid = buildCandidateScene(assets, journal, assets.origin, 0).grid;
  let result = planObservedDoorRoute(assets, journal, scene, start, target);
  assert.equal(result.status, 'planned');
  assert.equal(result.route.status, 'none');
  region.placements.pop();
  scene.grid = buildCandidateScene(assets, journal, assets.origin, 0).grid;
  assets.labels.clear();
  result = planObservedDoorRoute(assets, journal, scene, start, target);
  assert.equal(result.route.status, 'none');
  scene.grid.blocked[(target.x - 3200) * 64 + target.z - 3200] = 1;
  assert.equal(planObservedDoorRoute(assets, journal, scene, start, target).route.status, 'none');
});

test('stale, inconsistent and incomplete scene evidence fails closed', () => {
  const { assets, journal, scene, stale } = fixture();
  scene.grid.edges[1] ^= 1;
  assert.equal(
    planObservedDoorRoute(assets, journal, scene, start, target).reason,
    'scene-mismatch',
  );
  scene.grid.edges[1] ^= 1;
  assert.equal(
    planObservedDoorRoute(
      assets,
      { ...journal, events: journal.events.slice(0, -1) },
      scene,
      start,
      target,
    ).status,
    'unknown',
  );
  let calls = 0;
  scene.ticket = { isCurrent: () => ++calls === 1 };
  assert.equal(planObservedDoorRoute(assets, journal, scene, start, target).reason, 'scene-stale');
  scene.ticket = { isCurrent: () => false };
  stale();
  assert.equal(planObservedDoorRoute(assets, journal, scene, start, target).reason, 'scene-stale');
});
