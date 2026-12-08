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

test('sealed sessions without durable recovery refuse before connecting', async () => {
  let connected = false;
  let checked = false;
  await assert.rejects(
    runFormalClient({
      env: { RUNEHIVE_SEALED_SAMPLES: '1' },
      services: {
        wallSelfCheck: async () => {
          checked = true;
          return { ok: true };
        },
        connect: () => {
          connected = true;
        },
      },
    }),
    { message: 'SEALED_RECOVERY_REQUIRED' },
  );
  assert.equal(connected, false);
  assert.equal(checked, false);
});

test('unavailable wall refuses before attempting a game connection', async () => {
  let connected = false;
  await assert.rejects(
    runFormalClient({
      env: { RUNEHIVE_SEALED_SAMPLES: '1' },
      services: {
        beforeWalk: () => {},
        afterWalk: () => {},
        beforeChat: () => {},
        afterChat: () => {},
        beforeInteraction: () => {},
        afterInteraction: () => {},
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

test('sealed event loader allows only fixed names and never runs the handler in the worker', async () => {
  const { loadSealedEventScript } =
    await import('../../tools/headless-client/sealed-event-loader.mjs');
  const seen = [];
  const handler = await loadSealedEventScript(
    'chat/reply-when-named.mjs',
    async (input) => {
      seen.push(input);
      return { status: 'finished', reason: 'completed' };
    },
    async () => ({ name: 'chat/reply-when-named.mjs', run: () => seen.push('worker-ran') }),
  );
  await handler.run({}, new AbortController().signal, { text: 'hi' });
  assert.equal(seen.length, 1);
  assert.match(seen[0].scriptPath, /event-scripts\/chat\/reply-when-named\.mjs$/);
  assert.deepEqual(seen[0].event, { text: 'hi' });
  assert.match(handler.source, /eventScript/);
  await assert.rejects(loadSealedEventScript('../x.mjs'), { message: 'UNKNOWN_PASSIVE' });
  const failing = await loadSealedEventScript(
    'chat/reply-when-named.mjs',
    async () => ({ status: 'killed', reason: 'DEADLINE' }),
    async () => ({ run: () => {} }),
  );
  await assert.rejects(failing.run({}, new AbortController().signal, {}), {
    message: 'SEALED_SCRIPT_FAILED',
  });
});

test('the real wall runs the bundled chat event handler and its single reply', async (t) => {
  const { wallSupported } = await import('../../tools/script-wall/wall.mjs');
  const support = wallSupported();
  if (!support.ok) return t.skip(support.reason);
  const { loadSealedEventScript } =
    await import('../../tools/headless-client/sealed-event-loader.mjs');
  const handler = await loadSealedEventScript('chat/reply-when-named.mjs');
  const said = [];
  const player = {
    position: () => ({ status: 'known', tile: { x: 1, z: 1, level: 0 } }),
    say: async (text) => {
      said.push(text);
      return { status: 'sent', reason: 'written', requestSent: true };
    },
  };
  await handler.run(player, new AbortController().signal, {
    sender: 'Test',
    text: 'hello adrian',
    selfName: 'Adrian',
  });
  await handler.run(player, new AbortController().signal, {
    sender: 'Test',
    text: 'nothing',
    selfName: 'Adrian',
  });
  assert.deepEqual(said, ['Hi there, did you call?']);
});
