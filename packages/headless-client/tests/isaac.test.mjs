import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Isaac } from '../src/protocol/isaac.ts';
import { Isaac as ExperimentalIsaac } from '../../../tools/headless-experiment/isaac.mjs';

test('matches the pinned client vector', () => {
  const cipher = new Isaac([1, 2, 3, 4]);
  assert.deepEqual(
    Array.from({ length: 6 }, () => cipher.nextInt),
    [-621246914, 1957022519, -1345000077, -2021884860, -1882702437, 1616913581],
  );
});

test('matches the research implementation across multiple blocks and seeds', () => {
  for (const seed of [[], [0, 0, 0, 0], [1, -2, 3, -4], [2147483647, -2147483648]]) {
    const actual = new Isaac(seed);
    const reference = new ExperimentalIsaac(seed);
    for (let i = 0; i < 1025; i++) assert.equal(actual.nextInt, reference.nextInt);
  }
});

test('rejects malformed seeds instead of silently coercing', () => {
  for (const seed of [[NaN], [1.5], [2147483648], Array(257).fill(0)]) {
    assert.throws(() => new Isaac(seed), /INVALID_ISAAC_SEED/);
  }
});
