import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCandidateScene } from '../src/navigation/candidate-scene.ts';
import { planObservedDoorRoute } from '../src/navigation/observed-door-route.ts';

const window = { x: 3192, z: 3192 };
/** Confines the fixture scene to the start tile's zone, so its one door is the only way through. */
function zoneOnly(grid) {
  const blocked = Uint8Array.from(grid.blocked);
  for (let x = 0; x < 64; x++)
    for (let z = 0; z < 64; z++)
      if (
        Math.floor((window.x + x) / 8) !== Math.floor(3225 / 8) ||
        Math.floor((window.z + z) / 8) !== Math.floor(3226 / 8)
      )
        blocked[x * 64 + z] = 1;
  return { blocked, edges: Uint8Array.from(grid.edges) };
}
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
  const candidate = buildCandidateScene(assets, journal, origin, 0, window);
  assert.equal(candidate.status, 'candidate');
  let current = true;
  const scene = {
    origin: window,
    level: 0,
    grid: zoneOnly(candidate.grid),
    observed: new Uint8Array(4096).fill(1),
    ticket: { isCurrent: () => current },
  };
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
  scene.grid = zoneOnly(buildCandidateScene(assets, journal, assets.origin, 0, window).grid);
  let result = planObservedDoorRoute(assets, journal, scene, start, target);
  assert.equal(result.status, 'planned');
  assert.equal(result.route.status, 'none');
  region.placements.pop();
  scene.grid = zoneOnly(buildCandidateScene(assets, journal, assets.origin, 0, window).grid);
  assets.labels.clear();
  result = planObservedDoorRoute(assets, journal, scene, start, target);
  assert.equal(result.route.status, 'none');
  scene.grid.blocked[(target.x - 3192) * 64 + target.z - 3192] = 1;
  // A destination that cannot be stood on is approached, never entered.
  const approach = planObservedDoorRoute(assets, journal, scene, start, target);
  assert.equal(approach.partial, true);
  assert.ok(
    approach.route.status === 'none' ||
      !approach.route.path.some((tile) => tile.x === target.x - 3192 && tile.z === target.z - 3192),
  );
});

test('diagnostics distinguish masked targets and bounded observed door attribution', () => {
  const { assets, journal, scene, region } = fixture();
  let result = planObservedDoorRoute(assets, journal, scene, start, target);
  assert.equal(result.status, 'planned');
  assert.deepEqual(result.diagnostics, {
    target: 'walkable',
    openableDoors: 1,
    attributableDoors: 1,
    interactionGoals: null,
    interactionSides: null,
  });
  region.placements.push({ id: 3, x: 27, z: 28, level: 0, shape: 0, rotation: 3 });
  scene.grid = zoneOnly(buildCandidateScene(assets, journal, assets.origin, 0, window).grid);
  result = planObservedDoorRoute(assets, journal, scene, start, target);
  assert.equal(result.diagnostics.attributableDoors, 0);
  scene.grid.blocked[(target.x - window.x) * 64 + target.z - window.z] = 1;
  result = planObservedDoorRoute(assets, journal, scene, start, target, true);
  assert.equal(result.diagnostics.target, 'not-walkable-or-masked');
  assert.ok(result.diagnostics.interactionGoals <= 5);
  assert.ok(result.diagnostics.interactionSides.length <= 4);
  result = planObservedDoorRoute(assets, journal, scene, start, { x: 3250, z: 3226, level: 0 });
  assert.equal(result.diagnostics.target, 'outside-perception');
  assert.equal(result.diagnostics.interactionGoals, null);
});

test('diagnostics do not expose geometry hidden by a narrower perception mask', () => {
  const { assets, journal, scene } = fixture();
  scene.observed.fill(0);
  scene.observed[(start.x - window.x) * 64 + start.z - window.z] = 1;
  scene.grid.blocked.fill(1);
  scene.grid.blocked[(start.x - window.x) * 64 + start.z - window.z] = 0;
  const result = planObservedDoorRoute(assets, journal, scene, start, target, true);
  assert.equal(result.status, 'planned');
  assert.equal(result.partial, true);
  assert.equal(result.route.status, 'none');
  assert.deepEqual(result.diagnostics, {
    target: 'not-walkable-or-masked',
    openableDoors: 0,
    attributableDoors: 0,
    interactionGoals: null,
    interactionSides: null,
  });
});

test('a door outside actual perception is neither counted nor used', () => {
  const { assets, journal, scene } = fixture();
  const doorIndex = (3227 - window.x) * 64 + 3227 - window.z;
  scene.observed[doorIndex] = 0;
  scene.grid.blocked[doorIndex] = 1;
  const result = planObservedDoorRoute(assets, journal, scene, start, target);
  assert.equal(result.status, 'planned');
  assert.equal(result.diagnostics.openableDoors, 0);
  assert.equal(result.diagnostics.attributableDoors, 0);
  assert.equal(result.route.status, 'none');
});

test('item approach reaches a clear side through an observed door', () => {
  const { assets, journal, scene } = fixture();
  const item = { x: 3225, z: 3228, level: 0 };
  scene.grid.blocked[(item.x - window.x) * 64 + item.z - window.z] = 1;
  const result = planObservedDoorRoute(assets, journal, scene, start, item, true);
  assert.equal(result.status, 'planned');
  assert.equal(result.route.status, 'route');
  assert.equal(result.route.crossings.length, 1);
  assert.deepEqual(result.diagnostics.interactionSides, ['east', 'west', 'north']);
  const end = result.route.path.at(-1);
  assert.ok(end);
  assert.equal(Math.abs(end.x + window.x - item.x) + Math.abs(end.z + window.z - item.z), 1);
  assert.notDeepEqual({ x: end.x + window.x, z: end.z + window.z }, { x: 3225, z: 3227 });
});

test('item approach does not arrive on the wrong side of a wall', async () => {
  const { createLocalJourneyOperations } = await import('../src/navigation/local-journey.ts');
  const { assets, journal, scene } = fixture();
  const item = { x: 3225, z: 3228, level: 0 };
  scene.grid.blocked[(item.x - window.x) * 64 + item.z - window.z] = 1;
  const here = { x: 3225, z: 3227, level: 0 };
  const operations = createLocalJourneyOperations({
    position: () => ({ status: 'known', tile: here }),
    assets: () => assets,
    journal: () => journal,
    scene: () => scene,
  });
  const step = operations.plan(item, true);
  assert.notEqual(step.kind, 'arrived');
  assert.notEqual(step.kind, 'unavailable');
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

test('local journey performs guarded legs and replans after observed door removal', async () => {
  const { createLocalJourneyOperations } = await import('../src/navigation/local-journey.ts');
  const { JourneyRunner } = await import('../src/navigation/journey-runner.ts');
  const { assets, journal, scene, region } = fixture();
  let here = start;
  const sent = [];
  const ports = {
    assets: () => assets,
    journal: () => journal,
    scene: () => scene,
    position: () => ({ status: 'known', tile: here }),
    nearbyLocations: () => ({
      status: 'known',
      locations: [
        {
          id: 2,
          name: 'Door',
          tile: { x: 3227, z: 3227, level: 0 },
          distance: 0,
          options: [{ number: 1, label: 'Open' }],
        },
      ],
    }),
    walkTo: async (destination) => {
      sent.push(['walk', destination]);
      here = destination;
      return { status: 'completed', reason: 'arrival-observed', requestSent: true };
    },
    interact: async (door, option) => {
      sent.push(['open', door.id, option]);
      region.placements = region.placements.filter((item) => item.id !== 2);
      scene.grid = zoneOnly(buildCandidateScene(assets, journal, assets.origin, 0, window).grid);
      return { status: 'completed', reason: 'location-changed', requestSent: true, evidence: [] };
    },
  };
  const runner = new JourneyRunner(createLocalJourneyOperations(ports));
  assert.equal((await runner.run(target, new AbortController().signal)).status, 'completed');
  assert.deepEqual(
    sent.map((item) => item[0]),
    ['walk', 'open', 'walk'],
  );
  assert.deepEqual(sent[0][1], { x: 3227, z: 3227, level: 0 });
  assert.deepEqual(here, target);
});

test('local journey never acts after its observed starting position changes', async () => {
  const { createLocalJourneyOperations } = await import('../src/navigation/local-journey.ts');
  let sent = 0;
  const ops = createLocalJourneyOperations({
    position: () => ({ status: 'known', tile: target }),
    walkTo: async () => {
      sent++;
      throw Error('unexpected');
    },
  });
  const result = await ops.execute(
    { kind: 'walk', position: start, target },
    new AbortController().signal,
  );
  assert.deepEqual(result, { status: 'unknown', reason: 'position-changed-before-action' });
  assert.equal(sent, 0);
});

test('changed door options and uncertain actions never trigger follow-on movement', async () => {
  const { createLocalJourneyOperations } = await import('../src/navigation/local-journey.ts');
  const door = { x: 3227, z: 3227, level: 0 };
  let sent = 0;
  const ports = {
    position: () => ({ status: 'known', tile: start }),
    nearbyLocations: () => ({
      status: 'known',
      locations: [{ id: 2, tile: door, options: [{ number: 1, label: 'Close' }] }],
    }),
    interact: async () => {
      sent++;
      return { status: 'unknown', reason: 'uncertain' };
    },
  };
  const ops = createLocalJourneyOperations(ports);
  const step = { kind: 'transition', position: start, target: door, id: 2, option: 1 };
  assert.equal(
    (await ops.execute(step, new AbortController().signal)).reason,
    'door-or-option-changed',
  );
  assert.equal(sent, 0);
  ports.nearbyLocations = () => ({
    status: 'known',
    locations: [{ id: 2, tile: door, options: [{ number: 1, label: 'Open' }] }],
  });
  assert.equal((await ops.execute(step, new AbortController().signal)).status, 'unknown');
  assert.equal(sent, 1);
});

test('a walk across a zone boundary is one request, not split at the boundary', async () => {
  const { createLocalJourneyOperations } = await import('../src/navigation/local-journey.ts');
  const { assets, journal, scene } = fixture();
  scene.grid = buildCandidateScene(assets, journal, assets.origin, 0, window).grid;
  const here = { x: 3229, z: 3224, level: 0 };
  const destination = { x: 3234, z: 3224, level: 0 };
  const ops = createLocalJourneyOperations({
    position: () => ({ status: 'known', tile: here }),
    assets: () => assets,
    journal: () => journal,
    scene: () => scene,
  });
  const step = ops.plan(destination);
  assert.equal(step.kind, 'walk');
  assert.deepEqual(step.target, destination);
  assert.equal(step.handoffWithin, undefined, 'an exact destination is never handed over early');
});

test('a door on the boundary is opened before its crossing step', async () => {
  const { createLocalJourneyOperations } = await import('../src/navigation/local-journey.ts');
  const { assets, journal, scene, region } = fixture();
  region.placements.push({ id: 4, x: 32, z: 24, level: 0, shape: 0, rotation: 0 });
  assets.definitions.set(4, { width: 1, length: 1, blockwalk: true });
  assets.labels.set(4, { name: 'Door', options: ['Open'] });
  scene.grid = buildCandidateScene(assets, journal, assets.origin, 0, window).grid;
  for (let x = 0; x < 64; x++)
    for (let z = 0; z < 64; z++) {
      if (z !== 32 || x < 37 || x > 42) scene.grid.blocked[x * 64 + z] = 1;
    }
  const here = { x: 3231, z: 3224, level: 0 };
  const ops = createLocalJourneyOperations({
    position: () => ({ status: 'known', tile: here }),
    assets: () => assets,
    journal: () => journal,
    scene: () => scene,
  });
  const step = ops.plan({ x: 3234, z: 3224, level: 0 });
  assert.equal(step.kind, 'transition');
  assert.equal(step.id, 4);
  assert.deepEqual(step.target, { x: 3232, z: 3224, level: 0 });
});

test('only a sent walk that lost scene evidence is reported as interrupted', async () => {
  const { createLocalJourneyOperations } = await import('../src/navigation/local-journey.ts');
  const outcome = (reason, requestSent = true) => ({ status: 'unknown', reason, requestSent });
  let next = outcome('observation-invalidated');
  const ops = createLocalJourneyOperations({
    position: () => ({ status: 'known', tile: start }),
    walkTo: async () => next,
  });
  const step = { kind: 'walk', position: start, target };
  assert.equal((await ops.execute(step, new AbortController().signal)).status, 'interrupted');
  next = outcome('human-input-observed');
  assert.equal((await ops.execute(step, new AbortController().signal)).status, 'unknown');
  next = outcome('observation-invalidated', false);
  assert.equal((await ops.execute(step, new AbortController().signal)).status, 'unknown');
});

test('only a sent walk with observed arrival marks earlier interruptions superseded', async () => {
  const { createLocalJourneyOperations } = await import('../src/navigation/local-journey.ts');
  let next = { status: 'completed', reason: 'already-observed-at-destination', requestSent: false };
  const ops = createLocalJourneyOperations({
    position: () => ({ status: 'known', tile: start }),
    walkTo: async () => next,
  });
  const step = { kind: 'walk', position: start, target };
  assert.equal(
    (await ops.execute(step, new AbortController().signal)).supersedesInterrupted,
    undefined,
  );
  next = { status: 'completed', reason: 'arrival-observed', requestSent: true };
  assert.equal((await ops.execute(step, new AbortController().signal)).supersedesInterrupted, true);
});

test('a far destination is approached in observed steps, through a door, never beyond the scene', async () => {
  const { createLocalJourneyOperations } = await import('../src/navigation/local-journey.ts');
  const { assets, journal, scene } = fixture();
  const here = start;
  const ops = createLocalJourneyOperations({
    position: () => ({ status: 'known', tile: here }),
    assets: () => assets,
    journal: () => journal,
    scene: () => scene,
  });
  const far = { x: 3225, z: 3400, level: 0 };
  const step = ops.plan(far);
  assert.ok(['walk', 'transition'].includes(step.kind), JSON.stringify(step));
  assert.ok(step.target.z <= 3254 && step.target.z >= start.z - 1);
});

test('tries another observed climb after an action-free no-route plan', async () => {
  const { createLocalJourneyOperations } = await import('../src/navigation/local-journey.ts');
  const { assets, journal, scene } = fixture();
  const inaccessible = { x: 3228, z: 3230, level: 0 };
  const alternative = { x: 3231, z: 3226, level: 0 };
  for (let dx = -1; dx <= 1; dx++)
    for (let dz = -1; dz <= 1; dz++)
      if (dx || dz)
        scene.grid.blocked[(inaccessible.x + dx - window.x) * 64 + inaccessible.z + dz - window.z] =
          1;
  const location = (id, tile) => ({
    id,
    name: 'Ladder',
    tile,
    options: [{ number: 1, label: 'Climb-up' }],
  });
  const ops = createLocalJourneyOperations({
    position: () => ({ status: 'known', tile: start }),
    assets: () => assets,
    journal: () => journal,
    scene: () => scene,
    nearbyLocations: () => ({
      status: 'known',
      locations: [location(1, inaccessible), location(2, alternative)],
    }),
  });
  const step = ops.plan({ x: 3226, z: 3226, level: 1 });
  assert.equal(step.kind, 'walk');
  assert.deepEqual(step.target, alternative);
});

test('alternate climb search is bounded and does not bypass stale scenes', async () => {
  const { createLocalJourneyOperations } = await import('../src/navigation/local-journey.ts');
  const { assets, journal, scene, stale } = fixture();
  const tile = { x: 3228, z: 3230, level: 0 };
  for (let dx = -1; dx <= 1; dx++)
    for (let dz = -1; dz <= 1; dz++)
      if (dx || dz) scene.grid.blocked[(tile.x + dx - window.x) * 64 + tile.z + dz - window.z] = 1;
  const locations = Array.from({ length: 17 }, (_, id) => ({
    id,
    name: 'Ladder',
    tile,
    options: [{ number: 1, label: 'Climb-up' }],
  }));
  const ops = createLocalJourneyOperations({
    position: () => ({ status: 'known', tile: start }),
    assets: () => assets,
    journal: () => journal,
    scene: () => scene,
    nearbyLocations: () => ({ status: 'known', locations }),
  });
  assert.deepEqual(ops.plan({ ...target, level: 1 }), {
    kind: 'unavailable',
    reason: 'level-change-candidate-budget-exhausted',
  });
  stale();
  assert.deepEqual(ops.plan({ ...target, level: 1 }), {
    kind: 'unavailable',
    reason: 'scene-stale',
  });
});

test('level changes require an offered directional climb and never open a closed trapdoor', async () => {
  const { createLocalJourneyOperations } = await import('../src/navigation/local-journey.ts');
  let location = {
    id: 88,
    name: 'Trapdoor',
    tile: { x: 3226, z: 3226, level: 1 },
    options: [{ number: 1, label: 'Open' }],
  };
  const ops = createLocalJourneyOperations({
    position: () => ({ status: 'known', tile: { ...start, level: 1 } }),
    nearbyLocations: () => ({ status: 'known', locations: [location] }),
  });
  assert.deepEqual(ops.plan({ ...target, level: 0 }), {
    kind: 'unavailable',
    reason: 'no-level-change-in-view',
  });
  location = { ...location, options: [{ number: 3, label: 'Climb-down' }] };
  const step = ops.plan({ ...target, level: 0 });
  assert.equal(step.kind, 'transition');
  assert.equal(step.climb, 'down');
  assert.equal(step.option, 3);
  assert.deepEqual(ops.plan({ ...target, level: 2 }), {
    kind: 'unavailable',
    reason: 'no-level-change-in-view',
  });
});

test('a destination on another level is reached by the climb the client offers, never assumed', async () => {
  const { createLocalJourneyOperations } = await import('../src/navigation/local-journey.ts');
  const stairs = (x, z, label) => ({
    id: 77,
    name: 'Staircase',
    tile: { x, z, level: 0 },
    distance: 0,
    options: [{ number: 2, label }],
  });
  let listed = [stairs(3226, 3226, 'Climb-up')];
  const interactions = [];
  const ops = createLocalJourneyOperations({
    position: () => ({ status: 'known', tile: start }),
    nearbyLocations: () => ({ status: 'known', locations: listed }),
    interact: async (target, option) => {
      interactions.push([target.id, option]);
      return { status: 'completed', reason: 'outcome-observed', requestSent: true, evidence: [] };
    },
  });
  const upstairs = { ...target, level: 1 };
  const step = ops.plan(upstairs);
  assert.equal(step.kind, 'transition');
  assert.equal(step.climb, 'up');
  assert.deepEqual([step.id, step.option], [77, 2]);
  const done = await ops.execute(step, new AbortController().signal);
  assert.equal(done.status, 'completed');
  assert.deepEqual(interactions, [[77, 2]]);
  // The wrong direction, or a missing option, is never substituted.
  assert.deepEqual(ops.plan({ ...target, level: 2 }).kind, 'transition');
  listed = [stairs(3226, 3226, 'Climb-down')];
  assert.deepEqual(ops.plan(upstairs), { kind: 'unavailable', reason: 'no-level-change-in-view' });
  listed = [];
  assert.deepEqual(ops.plan(upstairs), { kind: 'unavailable', reason: 'no-level-change-in-view' });
  // A stair that changed after planning is not used.
  listed = [stairs(3226, 3226, 'Climb-up')];
  const stale = ops.plan(upstairs);
  listed = [stairs(3226, 3226, 'Climb-down')];
  assert.deepEqual(await ops.execute(stale, new AbortController().signal), {
    status: 'unknown',
    reason: 'door-or-option-changed',
  });
});
