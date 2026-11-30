import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeLocationArchive } from '../src/navigation/location-archive.ts';
import { decodeLocationCollision } from '../src/navigation/location-definition.ts';

const record = (bytes) => ({
  index: Uint8Array.from([0, 1, 0, bytes.length]),
  data: Uint8Array.from([0, 1, ...bytes]),
});
const definition = (bytes) => {
  const { index, data } = record(bytes);
  return decodeLocationCollision(index, data, 0);
};

test('decodes a bounded location placement and rejects missing terminators and invalid shapes', () => {
  assert.deepEqual(decodeLocationArchive(Uint8Array.from([1, 67, 41, 0, 0])), [
    { id: 0, level: 0, x: 1, z: 2, shape: 10, rotation: 1 },
  ]);
  assert.throws(
    () => decodeLocationArchive(Uint8Array.from([1, 67, 41, 0])),
    /TRUNCATED_LOCATION_ARCHIVE/,
  );
  assert.throws(
    () => decodeLocationArchive(Uint8Array.from([1, 67, 92, 0, 0])),
    /UNSUPPORTED_LOCATION_SHAPE/,
  );
  assert.throws(() => decodeLocationArchive(Uint8Array.from([0, 0])), /TRAILING_LOCATION_ARCHIVE/);
});

test('reads collision fields and client active defaults without retaining text', () => {
  assert.deepEqual(definition([14, 2, 15, 3, 30, 97, 10, 0]), {
    width: 2,
    length: 3,
    blockwalk: true,
    active: true,
  });
  assert.equal(definition([1, 0, 0]).active, false);
  assert.equal(definition([5, 0, 0]).active, true);
  assert.equal(definition([19, 0, 30, 97, 10, 0]).active, false);
  assert.equal(definition([74, 0]).blockwalk, false);
});

test('rejects malformed, ambiguous and unsupported configuration records', () => {
  assert.throws(() => definition([99, 0]), /UNKNOWN_LOCATION_OPCODE/);
  assert.throws(() => definition([2, 97]), /TRUNCATED_LOCATION_DEFINITION/);
  assert.throws(() => definition([19, 1, 19, 0, 0]), /AMBIGUOUS_LOCATION_DEFINITION/);
  assert.throws(() => definition([14, 0, 0]), /INVALID_LOCATION_DEFINITION/);
  assert.throws(
    () => decodeLocationCollision(Uint8Array.from([0, 1]), Uint8Array.from([0, 1]), 0),
    /INVALID_LOCATION_INDEX/,
  );
});
