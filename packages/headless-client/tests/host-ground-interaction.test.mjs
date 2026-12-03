import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HostInteraction } from '../src/session/host-interaction.ts';
import { GameEvidence } from '../src/state/evidence.ts';

const origin = { x: 3200, z: 3200 };
const regions = [-1, 0, 1].flatMap((dx) =>
  [-1, 0, 1].map((dz) => ({
    dx,
    dz,
    flags: new Uint8Array(4 * 4096),
    placements:
      dx === 0 && dz === 0 ? [{ id: 1, x: 30, z: 30, level: 0, shape: 10, rotation: 0 }] : [],
  })),
);
const assets = {
  origin,
  regions,
  definitions: new Map([[1, { width: 1, length: 1, blockwalk: true, active: true }]]),
  labels: new Map([[1, { name: 'Tree', options: ['Chop down', null, null, null, null] }]]),
  maximumFootprint: 1,
};
const resets = Array.from({ length: 7 }, (_, x) =>
  Array.from({ length: 7 }, (_, z) => ({
    kind: 'reset',
    zone: { x: 3224 + (x - 3) * 8, z: 3224 + (z - 3) * 8, level: 0 },
  })),
).flat();
const bones = { item: 526, count: 1, tile: { x: 3228, z: 3230, level: 0 } };

/** One fixture session with a tree, a stack of bones on the ground, and a recording send. */
function fixture({
  onSend,
  ground = { status: 'known', items: [bones] },
  blocked = [],
  edges = {},
} = {}) {
  const journal = {
    status: 'available',
    origin: { x: 3184, z: 3184 },
    centerZone: { x: 3224, z: 3224 },
    level: 0,
    events: [...resets, { kind: 'player-update-boundary' }],
  };
  const evidence = new GameEvidence();
  const sends = [];
  const session = {
    position: () => ({ status: 'known', tile: { x: 3226, z: 3230, level: 0 } }),
    sceneJournal: () => ({ ...journal, events: [...journal.events] }),
    evidence,
    scene: () => ({
      origin,
      level: 0,
      grid: {
        blocked: Uint8Array.from({ length: 4096 }, (_, i) => (blocked.includes(i) ? 1 : 0)),
        edges: Uint8Array.from({ length: 4096 }, (_, i) => edges[i] ?? 0),
      },
      ticket: { isCurrent: () => true },
    }),
    hasUnresolvedMovement: () => false,
    async send() {},
    groundItems: () => ground,
    groundOptions: (item) => (item === 526 ? [3] : null),
    async sendGroundItem(start, waypoints, request) {
      sends.push({ start, waypoints, request });
      onSend?.({ evidence });
    },
  };
  return { interaction: new HostInteraction({ staticAssets: assets }, session), sends };
}

/** Applies a backpack slot change the way the server reports one. */
function gainItem(evidence, item, count) {
  evidence.apply({
    name: 'UPDATE_INV_FULL',
    payload: Uint8Array.from([0x0c, 0x8e, 28, ...Array(28).fill([0, 0, 0]).flat()]),
  });
  evidence.apply({
    name: 'UPDATE_INV_FULL',
    payload: Uint8Array.from([
      0x0c,
      0x8e,
      28,
      (item + 1) >> 8,
      (item + 1) & 255,
      count,
      ...Array(27).fill([0, 0, 0]).flat(),
    ]),
  });
}

test('lists locations and ground items together and filters by kind', () => {
  const { interaction } = fixture();
  const all = interaction.nearbyObjects();
  assert.equal(all.status, 'known');
  assert.deepEqual(all.sources, { locations: true, groundItems: true });
  assert.deepEqual(
    all.objects.map((object) => [object.kind, object.distance]),
    [
      ['ground-item', 2],
      ['location', 4],
    ],
  );
  assert.deepEqual(interaction.nearbyObjects({ kind: 'ground-item' }).objects, [
    { kind: 'ground-item', ...bones, distance: 2, options: [] },
  ]);
  const trees = interaction.nearbyObjects({ kind: 'location' });
  assert.deepEqual(trees.sources, { locations: true, groundItems: false });
  assert.equal(trees.objects.length, 1);
  assert.deepEqual(interaction.nearbyObjects({ kind: 'monster' }), { status: 'unknown' });
});

test('an unobserved source is reported unknown rather than empty', () => {
  const { interaction } = fixture({ ground: { status: 'unknown', items: [] } });
  const view = interaction.nearbyObjects();
  assert.deepEqual(view.sources, { locations: true, groundItems: false });
  assert.deepEqual(
    view.objects.map((object) => object.kind),
    ['location'],
  );
});

test('taking a ground item sends one option and completes only when it enters the backpack', async () => {
  const { interaction, sends } = fixture({ onSend: ({ evidence }) => gainItem(evidence, 526, 1) });
  const [stack] = interaction.nearbyObjects({ kind: 'ground-item' }).objects;
  const outcome = await interaction.interact(stack, 3, AbortSignal.timeout(2000));
  assert.deepEqual(
    [outcome.status, outcome.reason, outcome.requestSent],
    ['completed', 'outcome-observed', true],
  );
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0].request, { x: 3228, z: 3230, item: 526, option: 3 });
  assert.deepEqual(sends[0].waypoints, [{ x: 3228, z: 3230, level: 0 }]);
});

test('without a backpack gain the outcome stays unknown and blocks the next action', async () => {
  const { interaction, sends } = fixture();
  const [stack] = interaction.nearbyObjects({ kind: 'ground-item' }).objects;
  const first = await interaction.interact(stack, 3, AbortSignal.timeout(100));
  assert.deepEqual(
    [first.status, first.reason, first.requestSent],
    ['unknown', 'deadline-or-cancellation', true],
  );
  const second = await interaction.interact(stack, 3, AbortSignal.timeout(100));
  assert.deepEqual([second.reason, second.requestSent], ['action-unresolved', false]);
  assert.equal(sends.length, 1);
});

test('stale targets and unoffered options are refused before sending', async () => {
  const { interaction, sends } = fixture();
  const [stack] = interaction.nearbyObjects({ kind: 'ground-item' }).objects;
  for (const [target, option, reason] of [
    [stack, 1, 'item-or-option-unavailable'],
    [stack, 2.5, 'item-or-option-unavailable'],
    [{ ...stack, item: 9 }, 3, 'item-or-option-unavailable'],
    [{ ...stack, tile: { ...stack.tile, x: 3229 } }, 3, 'ground-item-unavailable'],
    [{ ...stack, tile: { ...stack.tile, level: 1 } }, 3, 'ground-item-unavailable'],
  ]) {
    const outcome = await interaction.interact(target, option, AbortSignal.timeout(100));
    assert.deepEqual([outcome.reason, outcome.requestSent], [reason, false]);
  }
  assert.equal(sends.length, 0);
});

test('an unknown ground view refuses to send', async () => {
  const { interaction, sends } = fixture({ ground: { status: 'stale', items: [bones] } });
  const outcome = await interaction.interact(
    { kind: 'ground-item', ...bones, distance: 2, options: [] },
    3,
    AbortSignal.timeout(100),
  );
  assert.deepEqual([outcome.reason, outcome.requestSent], ['ground-item-unavailable', false]);
  assert.equal(sends.length, 0);
});

test('an item on a blocked tile is approached from a neighbour, as the client does', async () => {
  // Local tile of the bones is (28, 30); the grid indexes x * 64 + z.
  const { interaction, sends } = fixture({ blocked: [28 * 64 + 30] });
  const [stack] = interaction.nearbyObjects({ kind: 'ground-item' }).objects;
  await interaction.interact(stack, 3, AbortSignal.timeout(100));
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0].request, { x: 3228, z: 3230, item: 526, option: 3 });
  const last = sends[0].waypoints.at(-1);
  assert.equal(Math.abs(last.x - 3228) + Math.abs(last.z - 3230), 1);
});

test('an item enclosed on every side is still refused as having no route', async () => {
  const around = [27 * 64 + 30, 29 * 64 + 30, 28 * 64 + 29, 28 * 64 + 31, 28 * 64 + 30];
  const { interaction, sends } = fixture({ blocked: around });
  const [stack] = interaction.nearbyObjects({ kind: 'ground-item' }).objects;
  const outcome = await interaction.interact(stack, 3, AbortSignal.timeout(100));
  assert.deepEqual([outcome.reason, outcome.requestSent], ['no-route-in-scene', false]);
  assert.equal(sends.length, 0);
});

test('a server "can\'t reach that" ends the wait at once and leaves nothing in flight', async () => {
  const { interaction, sends } = fixture({
    onSend: ({ evidence }) =>
      evidence.apply({
        name: 'MESSAGE_GAME',
        payload: Uint8Array.from([...Buffer.from("I can't reach that!\n")]),
      }),
  });
  const [stack] = interaction.nearbyObjects({ kind: 'ground-item' }).objects;
  const started = Date.now();
  const first = await interaction.interact(stack, 3, AbortSignal.timeout(5000));
  assert.deepEqual(
    [first.status, first.reason, first.requestSent],
    ['unknown', 'cannot-reach-reported', true],
  );
  assert.ok(Date.now() - started < 2000);
  const second = await interaction.interact(stack, 3, AbortSignal.timeout(100));
  assert.notEqual(second.reason, 'action-unresolved');
  assert.equal(sends.length, 2);
});

test('a wall between a neighbour and the item rules that neighbour out', async () => {
  // Bones at local (28, 30) are blocked. A wall edge on the west tile (27, 30) facing east means
  // the server would not count that tile as reaching the item, so another side must be used.
  const west = 27 * 64 + 30;
  const { interaction, sends } = fixture({ blocked: [28 * 64 + 30], edges: { [west]: 4 } });
  const [stack] = interaction.nearbyObjects({ kind: 'ground-item' }).objects;
  await interaction.interact(stack, 3, AbortSignal.timeout(100));
  assert.equal(sends.length, 1);
  const last = sends[0].waypoints.at(-1);
  assert.notDeepEqual([last.x, last.z], [3227, 3230]);
  assert.equal(Math.abs(last.x - 3228) + Math.abs(last.z - 3230), 1);
});
