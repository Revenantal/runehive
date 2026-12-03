import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from '../../tools/headless-client/scripts/navigation/zone-probe.mjs';

test('chooses one nearby zone boundary and stops after observed arrival', async () => {
  const attempts = [];
  const result = await run(
    {
      position: () => ({ status: 'known', tile: { x: 3222, z: 3221, level: 0 } }),
      navigateTo: async (target) => {
        attempts.push(target);
        return { status: 'completed' };
      },
    },
    new AbortController().signal,
  );
  assert.deepEqual(attempts, [{ x: 3224, z: 3221, level: 0 }]);
  assert.equal(result.message, 'Zone crossing arrived');
});

test('does not retry an uncertain outcome', async () => {
  let attempts = 0;
  const result = await run(
    {
      position: () => ({ status: 'known', tile: { x: 3222, z: 3221, level: 0 } }),
      navigateTo: async () => {
        attempts++;
        return { status: 'unknown', reason: 'uncertain' };
      },
    },
    new AbortController().signal,
  );
  assert.equal(attempts, 1);
  assert.equal(result.status, 'warning');
});

test('does not invoke navigation when no boundary is close enough', async () => {
  let attempts = 0;
  const result = await run(
    {
      position: () => ({ status: 'known', tile: { x: 3203, z: 3203, level: 0 } }),
      navigateTo: async () => {
        attempts++;
      },
    },
    new AbortController().signal,
  );
  assert.equal(attempts, 0);
  assert.equal(result.status, 'warning');
});
