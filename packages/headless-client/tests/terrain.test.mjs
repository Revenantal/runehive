import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeTerrain, terrainGroundBlocks } from '../src/navigation/terrain.ts';

const plane = 64 * 64;

test('decodes default terrain and rejects truncated or trailing bytes', () => {
  assert.deepEqual(decodeTerrain(new Uint8Array(4 * plane)), new Uint8Array(4 * plane));
  assert.throws(() => decodeTerrain(new Uint8Array(4 * plane - 1)), /TRUNCATED_TERRAIN/);
  assert.throws(() => decodeTerrain(new Uint8Array(4 * plane + 1)), /TRAILING_TERRAIN/);
});

test('handles overlay, explicit height and terrain flag opcodes', () => {
  const data = Uint8Array.from([2, 4, 50, 1, 8, ...new Uint8Array(4 * plane - 1)]);
  const flags = decodeTerrain(data);
  assert.equal(flags[0], 1);
  assert.equal(terrainGroundBlocks(flags)[0], 1);
});

test('maps linked collision to the lower level and rejects invalid flag sizes', () => {
  const flags = new Uint8Array(4 * plane);
  flags[plane + 17] = 3;
  const blocks = terrainGroundBlocks(flags);
  assert.equal(blocks[17], 1);
  assert.equal(blocks[plane + 17], 0);
  assert.throws(() => terrainGroundBlocks(new Uint8Array(1)), /INVALID_TERRAIN_FLAGS/);
});
