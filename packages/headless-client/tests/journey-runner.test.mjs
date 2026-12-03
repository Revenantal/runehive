import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JourneyRunner } from '../src/navigation/journey-runner.ts';

const tile = (x) => ({ x, z: 1, level: 0 });
const walk = (x) => ({ kind: 'walk', position: tile(x), target: tile(x + 1) });
const done = { status: 'completed', reason: 'observed' };

test('replans after each confirmed step and requires observed arrival', async () => {
  let position = 0;
  let active = false;
  const runner = new JourneyRunner({
    plan: () => (position === 2 ? { kind: 'arrived', position: tile(2) } : walk(position)),
    execute: async () => {
      assert.equal(active, false);
      active = true;
      await Promise.resolve();
      position++;
      active = false;
      return done;
    },
  });
  assert.deepEqual(await runner.run(tile(2), new AbortController().signal), {
    status: 'completed',
    reason: 'arrival-observed',
  });
  assert.equal(position, 2);
  assert.equal(runner.progress.read().result.status, 'completed');
  await assert.rejects(
    runner.run(tile(2), new AbortController().signal),
    /JOURNEY_ALREADY_STARTED/,
  );
});

test('an uncertain action or thrown adapter stops all follow-on actions', async () => {
  for (const execute of [
    async () => ({ status: 'unknown', reason: 'write-unknown' }),
    async () => {
      throw Error('transport');
    },
  ]) {
    let calls = 0;
    const runner = new JourneyRunner({
      plan: () => walk(0),
      execute: async (...args) => {
        calls++;
        return execute(...args);
      },
    });
    assert.equal((await runner.run(tile(5), new AbortController().signal)).status, 'unknown');
    assert.equal(calls, 1);
  }
});

test('a confirmed refusal stops and reports blocked without trying another door', async () => {
  let calls = 0;
  const runner = new JourneyRunner({
    plan: () => walk(0),
    execute: async () => {
      calls++;
      return { status: 'refused', reason: 'server-refused' };
    },
  });
  assert.deepEqual(await runner.run(tile(5), new AbortController().signal), {
    status: 'blocked',
    reason: 'server-refused',
  });
  assert.equal(calls, 1);
});

test('cancellation during an action waits for its unknown result and never claims cancellation', async () => {
  const abort = new AbortController();
  let settle;
  let calls = 0;
  const runner = new JourneyRunner({
    plan: () => walk(0),
    execute: () => {
      calls++;
      return new Promise((resolve) => {
        settle = resolve;
      });
    },
  });
  const result = runner.run(tile(5), abort.signal);
  abort.abort();
  settle({ status: 'unknown', reason: 'action-outcome-unknown' });
  assert.deepEqual(await result, { status: 'unknown', reason: 'action-outcome-unknown' });
  assert.equal(calls, 1);
});

test('budget exhaustion and an unavailable scene remain unknown', async () => {
  let calls = 0;
  const runner = new JourneyRunner({
    plan: () => walk(0),
    execute: async () => {
      calls++;
      return done;
    },
  });
  assert.deepEqual(await runner.run(tile(5), new AbortController().signal, 2), {
    status: 'unknown',
    reason: 'action-budget-exhausted',
  });
  assert.equal(calls, 2);
  const unavailable = new JourneyRunner({
    plan: () => ({ kind: 'unavailable', reason: 'scene-unknown' }),
    execute: async () => {
      throw Error('must not execute');
    },
  });
  assert.deepEqual(await unavailable.run(tile(5), new AbortController().signal), {
    status: 'unknown',
    reason: 'scene-unknown',
  });
});

test('transition progress uses the newly observed position after confirmed action', async () => {
  let moved = false;
  const runner = new JourneyRunner({
    plan: () =>
      moved
        ? { kind: 'arrived', position: tile(2) }
        : { kind: 'transition', position: tile(0), target: tile(1), id: 7, option: 1 },
    execute: async () => {
      moved = true;
      return done;
    },
  });
  await runner.run(tile(2), new AbortController().signal);
  const event = runner.progress
    .read()
    .events.find(({ update }) => update.type === 'transition-observed');
  assert.deepEqual(event.update.position, tile(2));
  assert.deepEqual(event.update.transition, tile(1));
});

test('malformed action outcomes fail closed', async () => {
  const runner = new JourneyRunner({
    plan: () => walk(0),
    execute: async () => ({ status: 'maybe' }),
  });
  assert.deepEqual(await runner.run(tile(2), new AbortController().signal), {
    status: 'unknown',
    reason: 'invalid-action-outcome',
  });
});
