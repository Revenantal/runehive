import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeLocationOption } from '../src/protocol/interaction.ts';
import { encodeWalk } from '../src/protocol/walk.ts';
import { LocationCollisionIndex } from '../src/navigation/location-definition.ts';

const cipher = { nextInt: 0 };

test('location options use their own opcodes and big-endian fields', () => {
  assert.deepEqual(
    [...encodeLocationOption(cipher, { x: 3230, z: 3231, id: 1276, option: 1 })],
    [215, 12, 158, 12, 159, 4, 252],
  );
  assert.equal(encodeLocationOption(cipher, { x: 1, z: 2, id: 3, option: 5 })[0], 127);
});

test('invalid location requests are rejected before the cipher is used', () => {
  let used = 0;
  const counting = {
    get nextInt() {
      used++;
      return 0;
    },
  };
  for (const request of [
    { x: -1, z: 0, id: 0, option: 1 },
    { x: 0, z: 0, id: 70000, option: 1 },
    { x: 0, z: 0, id: 0, option: 6 },
    { x: 0, z: 0, id: 0, option: 1.5 },
  ])
    assert.throws(() => encodeLocationOption(counting, request), /INVALID_LOCATION_INTERACTION/);
  assert.equal(used, 0);
});

test('an operation-click walk keeps a pending interaction and uses opcode 138', () => {
  const start = { x: 3200, z: 3200, level: 0 };
  const waypoint = { x: 3203, z: 3200, level: 0 };
  assert.equal(encodeWalk(cipher, start, [waypoint], true)[0], 138);
  assert.equal(encodeWalk(cipher, start, [waypoint])[0], 207);
});

test('location labels keep the client name and numbered options and hide hidden ones', () => {
  const ascii = (value) => [...Buffer.from(`${value}\n`, 'latin1')];
  const record = [
    2,
    ...ascii('Tree'),
    30,
    ...ascii('Chop down'),
    31,
    ...ascii('hidden'),
    32,
    ...ascii('Examine'),
    0,
  ];
  const index = Uint8Array.from([0, 1, record.length >> 8, record.length & 255]);
  const loc = new LocationCollisionIndex(index, Uint8Array.from([0, 1, ...record]));
  assert.deepEqual(loc.label(0), {
    name: 'Tree',
    options: ['Chop down', null, 'Examine', null, null],
  });
  assert.equal(loc.get(0).width, 1);
});

test('ground item options use their own opcodes and reject invalid input before the cipher', async () => {
  const { encodeGroundItemOption } = await import('../src/protocol/interaction.ts');
  assert.deepEqual(
    [...encodeGroundItemOption(cipher, { x: 3230, z: 3231, item: 526, option: 3 })],
    [108, 12, 158, 12, 159, 2, 14],
  );
  let used = 0;
  const counting = {
    get nextInt() {
      used++;
      return 0;
    },
  };
  for (const request of [
    { x: -1, z: 0, item: 0, option: 3 },
    { x: 0, z: 0, item: 70000, option: 3 },
    { x: 0, z: 0, item: 0, option: 6 },
    { x: 0, z: 0, item: 0, option: 2.5 },
  ])
    assert.throws(() => encodeGroundItemOption(counting, request), {
      message: 'INVALID_GROUND_ITEM_INTERACTION',
    });
  assert.equal(used, 0);
});
