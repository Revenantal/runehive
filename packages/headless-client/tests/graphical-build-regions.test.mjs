import assert from 'node:assert/strict';
import { test } from 'node:test';
import { graphicalBuildRegions } from '../src/navigation/graphical-build-regions.ts';

const rebuild = (x, z) => Uint8Array.of(x >> 8, x & 255, z >> 8, z & 255);

test('selects only regions intersecting the graphical build area', () => {
  assert.deepEqual(graphicalBuildRegions(rebuild(400, 400)), [
    { x: 49, z: 49, request: true },
    { x: 49, z: 50, request: true },
    { x: 50, z: 49, request: true },
    { x: 50, z: 50, request: true },
  ]);
  assert.equal(graphicalBuildRegions(rebuild(400, 404)).length, 6);
  const nine = graphicalBuildRegions(rebuild(404, 404));
  assert.equal(nine.length, 9);
  assert.deepEqual(nine.at(0), { x: 49, z: 49, request: true });
  assert.deepEqual(nine.at(-1), { x: 51, z: 51, request: true });
});

test('preserves the pinned client tutorial region exclusion without inventing data', () => {
  const regions = graphicalBuildRegions(rebuild(392, 384));
  assert.deepEqual(
    regions.find((region) => region.x === 49 && region.z === 47),
    { x: 49, z: 47, request: false },
  );
  assert.equal(regions.length, 4);
  assert.equal(regions.filter((region) => region.request).length, 3);
});

test('rejects malformed and unsupported edge rebuilds instead of guessing', () => {
  assert.throws(() => graphicalBuildRegions(Uint8Array.of(1)), /INVALID_REBUILD_PACKET/);
  for (const [x, z] of [
    [5, 400],
    [400, 5],
    [2042, 400],
    [400, 2042],
  ])
    assert.throws(() => graphicalBuildRegions(rebuild(x, z)), /UNSUPPORTED_BUILD_AREA/);
});
