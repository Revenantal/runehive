import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateCandidateCoverage } from '../src/navigation/scene-coverage.ts';

const origin = { x: 3200, z: 3200 };
const regions = () =>
  [-1, 0, 1].flatMap((dx) =>
    [-1, 0, 1].map((dz) => ({ dx, dz, flags: new Uint8Array(4 * 4096), placements: [] })),
  );
const zones = () =>
  Array.from({ length: 24 }, (_, x) =>
    Array.from({ length: 24 }, (_, z) => ({ x: 3136 + x * 8, z: 3136 + z * 8, level: 0 })),
  ).flat();
const at = (x, z) => x * 64 + z;

test('excludes unknown neighboring zone anchors even when the destination zone is observed', () => {
  const known = zones();
  const all = calculateCandidateCoverage(origin, 0, regions(), known, 16);
  assert.equal(all.unavailable[at(8, 8)], 0);
  const missing = known.filter((zone) => !(zone.x === 3192 && zone.z === 3192));
  const partial = calculateCandidateCoverage(origin, 0, regions(), missing, 16);
  assert.equal(partial.unavailable[at(8, 8)], 1);
  assert.equal(partial.unavailable[at(32, 32)], 0);
  assert.equal(partial.unavailable[at(0, 32)], 1);
});

test('excludes tiles affected by a bridge anchor in a neighboring region', () => {
  const assets = regions();
  const western = assets.find((region) => region.dx === -1 && region.dz === 0);
  western.flags[4096 + 63 * 64 + 8] = 2;
  const result = calculateCandidateCoverage(origin, 0, assets, zones(), 16);
  assert.equal(result.unavailable[at(8, 8)], 1);
  assert.equal(result.unavailable[at(32, 32)], 0);
});

test('a shifted window covers both sides of a region seam only when observed', () => {
  const window = { x: 3232, z: 3200 };
  const maps = regions();
  const all = calculateCandidateCoverage(origin, 0, maps, zones(), 1, window);
  assert.equal(all.unavailable[at(31, 24)], 0);
  assert.equal(all.unavailable[at(32, 24)], 0);
  const missing = zones().filter((zone) => !(zone.x === 3264 && zone.z === 3224));
  assert.equal(
    calculateCandidateCoverage(origin, 0, maps, missing, 1, window).unavailable[at(32, 24)],
    1,
  );
  const east = maps.find((region) => region.dx === 1 && region.dz === 0);
  east.flags[4096 + 24] = 2;
  assert.equal(
    calculateCandidateCoverage(origin, 0, maps, zones(), 1, window).unavailable[at(32, 24)],
    1,
  );
});

test('rejects invalid bounds, missing assets, malformed terrain and mismatched levels', () => {
  const assets = regions();
  assert.throws(
    () => calculateCandidateCoverage(origin, 0, assets.slice(1), zones(), 16),
    /INCOMPLETE_NEIGHBOR_COVERAGE/,
  );
  assert.throws(
    () => calculateCandidateCoverage(origin, 0, assets, zones(), 65),
    /INVALID_COVERAGE_INPUT/,
  );
  assert.throws(
    () => calculateCandidateCoverage(origin, 1, assets, zones(), 16),
    /INVALID_COVERAGE_ZONE/,
  );
  assets[0].flags = new Uint8Array(3);
  assert.throws(
    () => calculateCandidateCoverage(origin, 0, assets, [], 16),
    /INVALID_COVERAGE_REGION/,
  );
});
