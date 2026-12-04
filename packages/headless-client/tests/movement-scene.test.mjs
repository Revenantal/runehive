import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MovementSceneProvider } from '../src/navigation/movement-scene.ts';
import { SceneFreshness } from '../src/navigation/scene-freshness.ts';
import { MovementController } from '../src/actions/movement-controller.ts';
import { hasObservedRefreshEvidence } from '../src/navigation/observed-refresh.ts';

const origin = { x: 3200, z: 3200 };
const regions = [-1, 0, 1].flatMap((dx) =>
  [-1, 0, 1].map((dz) => ({ dx, dz, flags: new Uint8Array(4 * 4096), placements: [] })),
);
const assets = { origin, regions, definitions: new Map(), maximumFootprint: 1 };
const journal = {
  status: 'available',
  origin: { x: 3184, z: 3184 },
  centerZone: { x: 3208, z: 3208 },
  level: 0,
  events: [
    ...[0, 8, 16, 24, 32].flatMap((x) =>
      [0, 8, 16, 24, 32].map((z) => ({
        kind: 'reset',
        zone: { x: 3200 + x, z: 3200 + z, level: 0 },
      })),
    ),
    { kind: 'player-update-boundary' },
  ],
};
const window = { x: 3176, z: 3176 };
const position = { status: 'known', tile: { x: 3210, z: 3210, level: 0 } };
const observed = () => ({
  origin: window,
  level: 0,
  observed: new Uint8Array(4096).fill(1),
  ticket: { isCurrent: () => true },
});

test('never authorizes an unverified candidate by default', () => {
  const provider = new MovementSceneProvider(
    assets,
    new SceneFreshness(),
    () => journal,
    () => position,
    undefined,
    observed,
  );
  assert.equal(provider.capture(), null);
});

test('refresh evidence alone cannot authorize an unseen candidate', () => {
  const refreshed = {
    ...journal,
    events: [
      ...[-3, -2, -1, 0, 1, 2, 3].flatMap((dx) =>
        [-3, -2, -1, 0, 1, 2, 3].map((dz) => ({
          kind: 'reset',
          zone: { x: journal.centerZone.x + dx * 8, z: journal.centerZone.z + dz * 8, level: 0 },
        })),
      ),
      { kind: 'player-update-boundary' },
    ],
  };
  assert.equal(
    new MovementSceneProvider(
      assets,
      new SceneFreshness(),
      () => refreshed,
      () => position,
      hasObservedRefreshEvidence,
    ).capture(),
    null,
  );
  const scene = new MovementSceneProvider(
    assets,
    new SceneFreshness(),
    () => refreshed,
    () => position,
    hasObservedRefreshEvidence,
    observed,
  ).capture();
  assert.equal(scene?.ticket.isCurrent(), true);
});

test('scene verification without perception evidence cannot authorize movement', () => {
  const provider = new MovementSceneProvider(
    assets,
    new SceneFreshness(),
    () => journal,
    () => position,
    () => true,
  );
  assert.equal(provider.capture(), null);
});

test('masks unobserved tiles and invalidates a ticket when perception expires', () => {
  let current = true;
  const coverage = new Uint8Array(4096);
  coverage[34 * 64 + 34] = 1;
  coverage[35 * 64 + 34] = 1;
  const perception = () => ({
    origin: window,
    level: 0,
    observed: coverage,
    ticket: { isCurrent: () => current },
  });
  const scene = new MovementSceneProvider(
    assets,
    new SceneFreshness(),
    () => journal,
    () => position,
    () => true,
    perception,
  ).capture();
  assert.equal(scene.grid.blocked[34 * 64 + 34], 0);
  assert.equal(scene.grid.blocked[35 * 64 + 34], 0);
  assert.equal(scene.grid.blocked[36 * 64 + 34], 1);
  coverage[36 * 64 + 34] = 1;
  assert.equal(scene.grid.blocked[36 * 64 + 34], 1);
  assert.equal(scene.observed[36 * 64 + 34], 0);
  assert.equal(scene.ticket.isCurrent(), true);
  current = false;
  assert.equal(scene.ticket.isCurrent(), false);
});

test('a fogged destination cannot send movement even when the static candidate is clear', async () => {
  const coverage = new Uint8Array(4096);
  coverage[34 * 64 + 34] = 1;
  const scene = new MovementSceneProvider(
    assets,
    new SceneFreshness(),
    () => journal,
    () => position,
    () => true,
    () => ({ origin: window, level: 0, observed: coverage, ticket: { isCurrent: () => true } }),
  ).capture();
  let sends = 0;
  const controller = new MovementController({
    position: () => position,
    scene: () => scene,
    async send() {
      sends++;
    },
  });
  const outcome = await controller.moveTo(
    { x: 3211, z: 3210, level: 0 },
    new AbortController().signal,
  );
  assert.equal(outcome.status, 'unknown');
  assert.equal(sends, 0);
});

test('rejects invalid, mismatched, stale or missing-start perception coverage', () => {
  const attempt = (coverage) =>
    new MovementSceneProvider(
      assets,
      new SceneFreshness(),
      () => journal,
      () => position,
      () => true,
      () => coverage,
    ).capture();
  assert.equal(attempt({ ...observed(), origin: { x: 3264, z: 3200 } }), null);
  assert.equal(attempt({ ...observed(), level: 1 }), null);
  assert.equal(attempt({ ...observed(), observed: new Uint8Array(10) }), null);
  assert.equal(attempt({ ...observed(), observed: new Uint8Array(4096) }), null);
  const invalid = new Uint8Array(4096).fill(1);
  invalid[0] = 2;
  assert.equal(attempt({ ...observed(), observed: invalid }), null);
  assert.equal(attempt({ ...observed(), ticket: { isCurrent: () => false } }), null);
  let reads = 0;
  assert.equal(attempt({ ...observed(), ticket: { isCurrent: () => ++reads === 1 } }), null);
});

test('returns a ticket for independently approved candidate and invalidates it on scene events', () => {
  const freshness = new SceneFreshness();
  const provider = new MovementSceneProvider(
    assets,
    freshness,
    () => journal,
    () => position,
    () => true,
    observed,
  );
  const scene = provider.capture();
  assert.equal(scene.ticket.isCurrent(), true);
  assert.equal(scene.grid.blocked[34 * 64 + 34], 0);
  assert.equal(scene.grid.blocked[42 * 64 + 34], 0);
  freshness.onPacket('LOC_DEL');
  assert.equal(scene.ticket.isCurrent(), false);
});

test('refuses changing positions, invalidated capture and verifier failures', () => {
  const freshness = new SceneFreshness();
  let read = 0;
  const changed = new MovementSceneProvider(
    assets,
    freshness,
    () => journal,
    () => (read++ ? { status: 'stale' } : position),
    () => true,
    observed,
  );
  assert.equal(changed.capture(), null);
  const invalidated = new MovementSceneProvider(
    assets,
    freshness,
    () => journal,
    () => position,
    () => {
      freshness.invalidate();
      return true;
    },
    observed,
  );
  assert.equal(invalidated.capture(), null);
  const error = new MovementSceneProvider(
    assets,
    freshness,
    () => journal,
    () => position,
    () => {
      throw new Error('untrusted detail');
    },
    observed,
  );
  assert.equal(error.capture(), null);
});
