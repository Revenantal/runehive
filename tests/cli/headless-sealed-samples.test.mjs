import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSealedSampleScript } from '../../tools/headless-client/sealed-sample-loader.mjs';
import { runFormalClient } from '../../tools/headless-client/run.mjs';

test('sealed sample loader allows only fixed names and delegates without importing the sample', async () => {
  const calls = [];
  const sample = await loadSealedSampleScript('general/idle.mjs', async (input) => {
    calls.push(input);
    return { status: 'finished', reason: 'completed' };
  });
  const signal = new AbortController().signal;
  const player = Object.freeze({ position: () => ({ status: 'unknown' }) });
  await sample.run(player, signal);
  assert.match(sample.source, /export async function run/);
  assert.match(calls[0].scriptPath, /scripts\/general\/idle\.mjs$/);
  assert.equal(calls[0].player, player);
  assert.equal(calls[0].signal, signal);
  await assert.rejects(loadSealedSampleScript('../outside.mjs'), { message: 'UNKNOWN_SCRIPT' });
});

test('sealed sample failures are not silently retried in the worker', async () => {
  const sample = await loadSealedSampleScript('general/idle.mjs', async () => ({
    status: 'killed',
    reason: 'DEADLINE',
  }));
  await assert.rejects(sample.run({}, new AbortController().signal), {
    message: 'SEALED_SCRIPT_FAILED',
  });
});

test('unavailable wall refuses before attempting a game connection', async () => {
  let connected = false;
  await assert.rejects(
    runFormalClient({
      env: { RUNEHIVE_SEALED_SAMPLES: '1' },
      services: {
        wallSelfCheck: async () => ({ ok: false, reason: 'WALL_SELF_CHECK_FAILED' }),
        connect: () => {
          connected = true;
        },
      },
    }),
    { message: 'SEALED_WALL_UNAVAILABLE' },
  );
  assert.equal(connected, false);
});

test('the fixed idle sample executes inside the real wall and cancels', async (t) => {
  const { wallSupported } = await import('../../tools/script-wall/wall.mjs');
  const support = wallSupported();
  if (!support.ok) return t.skip(support.reason);
  const sample = await loadSealedSampleScript('general/idle.mjs');
  const controller = new AbortController();
  const running = sample.run({}, controller.signal);
  await new Promise((resolve) => setTimeout(resolve, 200));
  controller.abort();
  await running;
});
