import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HostInteraction } from '../src/session/host-interaction.ts';
import { GameEvidence } from '../src/state/evidence.ts';

const origin = { x: 3200, z: 3200 };
// A closed door (shape 0, rotation 1) at world (3228, 3232), local (28, 32).
const door = { id: 5, x: 28, z: 32, level: 0, shape: 0, rotation: 1 };
const regions = [-1, 0, 1].flatMap((dx) =>
  [-1, 0, 1].map((dz) => ({
    dx,
    dz,
    flags: new Uint8Array(4 * 4096),
    placements: dx === 0 && dz === 0 ? [door] : [],
  })),
);
const assets = {
  origin,
  regions,
  definitions: new Map([[5, { width: 1, length: 1, blockwalk: true, active: true }]]),
  labels: new Map([[5, { name: 'Door', options: ['Open', null, null, null, null] }]]),
  maximumFootprint: 1,
};
const resets = Array.from({ length: 7 }, (_, x) =>
  Array.from({ length: 7 }, (_, z) => ({
    kind: 'reset',
    zone: { x: 3224 + (x - 3) * 8, z: 3224 + (z - 3) * 8, level: 0 },
  })),
).flat();

/** A fixture session standing at the given tile, recording what is sent. */
function fixture(position) {
  const journal = {
    status: 'available',
    origin: { x: 3184, z: 3184 },
    centerZone: { x: 3224, z: 3224 },
    level: 0,
    events: [...resets, { kind: 'player-update-boundary' }],
  };
  const sends = [];
  const session = {
    position: () => ({ status: 'known', tile: { ...position, level: 0 } }),
    sceneJournal: () => ({ ...journal, events: [...journal.events] }),
    evidence: new GameEvidence(),
    scene: () => ({
      origin,
      level: 0,
      grid: { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) },
      ticket: { isCurrent: () => true },
    }),
    hasUnresolvedMovement: () => false,
    async send(start, waypoints, request) {
      sends.push({ start, waypoints, request });
    },
  };
  return { interaction: new HostInteraction({ staticAssets: assets }, session), sends };
}

test('a door is opened from its own tile, not from a neighbour the server would refuse', async () => {
  // The character stands south of the door, where the server does not accept a north-facing wall.
  const { interaction, sends } = fixture({ x: 3228, z: 3230 });
  const [found] = interaction.nearby().locations;
  assert.equal(found.name, 'Door');
  await interaction.interact(found, 1, AbortSignal.timeout(100));
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0].request, { x: 3228, z: 3232, id: 5, option: 1 });
  assert.deepEqual(sends[0].waypoints.at(-1), { x: 3228, z: 3232, level: 0 });
});

test('a character already on the door tile sends the option without walking', async () => {
  const { interaction, sends } = fixture({ x: 3228, z: 3232 });
  const [found] = interaction.nearby().locations;
  await interaction.interact(found, 1, AbortSignal.timeout(100));
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0].waypoints, []);
});
