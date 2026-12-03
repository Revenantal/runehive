import test from 'node:test';
import assert from 'node:assert/strict';
import { createAutomaticRecovery } from '../../tools/bot-service/automatic-recovery.mjs';

function setup(start) {
  const timers = [];
  const recovery = createAutomaticRecovery({
    start,
    schedule(fn, delay) {
      const timer = { fn, delay, cancelled: false };
      timers.push(timer);
      return timer;
    },
    unschedule(timer) {
      timer.cancelled = true;
    },
  });
  return { recovery, timers };
}
const normal = { name: 'Test', run: 'original', logout: 'unknown' };

test('unexpected loss schedules at most three read-only attempts', async () => {
  const attempts = [];
  const { recovery, timers } = setup(async (request) => {
    attempts.push(request);
    throw new Error('offline');
  });
  recovery.track('Test', 'secret', 'original');
  recovery.onExit(normal, { connected: true, stopping: false, recovery: false });
  assert.equal(timers[0].delay, 11000);
  await timers[0].fn();
  await timers[1].fn();
  await timers[2].fn();
  assert.deepEqual(
    timers.map((timer) => timer.delay),
    [11000, 15000, 15000],
  );
  assert.equal(attempts.length, 3);
  assert.ok(attempts.every((item) => item.command === 'bot-recover'));
  recovery.onExit(normal, { connected: true, stopping: false, recovery: false });
  assert.equal(timers.length, 3, 'exhaustion removes the job');
});

test('a failed recovery retries, but a connected recovery ends the job', async () => {
  let next = 0;
  const { recovery, timers } = setup(async () => ({ run: `recovery-${++next}` }));
  recovery.track('Test', 'secret', 'original');
  recovery.onExit(normal, { connected: true, stopping: false, recovery: false });
  await timers[0].fn();
  recovery.onExit(
    { ...normal, run: 'stale' },
    { connected: false, stopping: false, recovery: true },
  );
  assert.equal(timers.length, 1);
  recovery.onExit(
    { ...normal, run: 'recovery-1' },
    { connected: false, stopping: false, recovery: true },
  );
  await timers[1].fn();
  recovery.onExit(
    { ...normal, run: 'recovery-2' },
    { connected: true, stopping: false, recovery: true },
  );
  assert.equal(timers.length, 2);
});

test('operator stop and cancellation prevent delayed starts, including an in-flight attach', async () => {
  let permit;
  let finish;
  const { recovery, timers } = setup(async (_request, allowed) => {
    permit = allowed;
    await new Promise((resolve) => {
      finish = resolve;
    });
    assert.equal(allowed(), false);
    throw new Error('cancelled');
  });
  recovery.track('Test', 'secret', 'original');
  recovery.onExit(normal, { connected: true, stopping: true, recovery: false });
  assert.equal(timers.length, 0);
  recovery.track('Test', 'secret', 'original');
  recovery.onExit(normal, { connected: true, stopping: false, recovery: false });
  const pending = timers[0].fn();
  assert.equal(permit(), true);
  recovery.cancel('test');
  finish();
  await pending;
  assert.equal(timers.length, 1);
});

test('closed logout and pre-login failures never trigger automatic reconnect', () => {
  const { recovery, timers } = setup(async () => {
    throw new Error('unexpected');
  });
  recovery.track('Test', 'secret', 'original');
  recovery.onExit(
    { ...normal, logout: 'closed' },
    { connected: true, stopping: false, recovery: false },
  );
  recovery.track('Test', 'secret', 'original');
  recovery.onExit(normal, { connected: false, stopping: false, recovery: false });
  recovery.close();
  assert.equal(timers.length, 0);
});
