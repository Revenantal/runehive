import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from '../../tools/headless-client/scripts/navigation/local-probe.mjs';

test('probe stops after arrival and chooses one adjacent destination', async () => {
  const attempts = [];
  const result = await run(
    {
      position: () => ({ status: 'known', tile: { x: 5, z: 5, level: 0 } }),
      navigateTo: async (target) => {
        attempts.push(target);
        return { status: 'completed' };
      },
    },
    new AbortController().signal,
  );
  assert.equal(result.message, 'Local navigation arrived');
  assert.deepEqual(attempts, [{ x: 6, z: 5, level: 0 }]);
});

test('probe never follows an uncertain sent action with another request', async () => {
  let count = 0;
  await run(
    {
      position: () => ({ status: 'known', tile: { x: 5, z: 5, level: 0 } }),
      navigateTo: async () => {
        count++;
        return { status: 'unknown', reason: 'deadline' };
      },
    },
    new AbortController().signal,
  );
  assert.equal(count, 1);
});
