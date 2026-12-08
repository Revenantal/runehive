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

test('an unexplained position jump, such as a respawn, stops without another action', async () => {
  let calls = 0;
  let position = tile(0);
  const runner = new JourneyRunner({
    plan: () => ({ kind: 'walk', position, target: tile(positionX(position) + 3) }),
    execute: async () => {
      calls++;
      position = { x: 500, z: 1, level: 0 };
      return done;
    },
  });
  const result = await runner.run(tile(900), new AbortController().signal);
  assert.deepEqual(result, { status: 'unknown', reason: 'unexpected-position-discontinuity' });
  assert.equal(calls, 1);
});

test('ordinary partial progress and observed ladder climbs remain continuous', async () => {
  let calls = 0;
  let position = { x: 0, z: 1, level: 0 };
  const runner = new JourneyRunner({
    plan: () =>
      calls === 0
        ? { kind: 'walk', position, target: tile(10) }
        : calls === 1
          ? { kind: 'transition', position, target: tile(8), id: 1, option: 1, climb: 'up' }
          : { kind: 'arrived', position },
    execute: async () => {
      calls++;
      position = calls === 1 ? tile(6) : { x: 8, z: 1, level: 1 };
      return done;
    },
  });
  assert.equal((await runner.run(tile(8), new AbortController().signal)).status, 'completed');
});

function positionX(position) {
  return position.x;
}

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

test('cancellation after an interrupted sent walk remains unknown', async () => {
  for (const cancelDuringWait of [false, true]) {
    const abort = new AbortController();
    let calls = 0;
    const runner = new JourneyRunner({
      plan: () => walk(0),
      execute: async () => {
        calls++;
        if (!cancelDuringWait) abort.abort();
        return { status: 'interrupted', reason: 'observation-invalidated' };
      },
      waitForScene: async () => {
        abort.abort();
        throw new Error('aborted');
      },
    });
    assert.deepEqual(await runner.run(tile(5), abort.signal), {
      status: 'unknown',
      reason: 'interrupted-walk-unresolved',
    });
    assert.equal(calls, 1);
  }
});

test('only a later confirmed sent walk clears interruption uncertainty', async () => {
  for (const supersedesInterrupted of [false, true]) {
    const abort = new AbortController();
    let calls = 0;
    const runner = new JourneyRunner({
      plan: () => walk(calls),
      execute: async () => {
        calls++;
        if (calls === 1) return { status: 'interrupted', reason: 'observation-invalidated' };
        abort.abort();
        return { status: 'completed', reason: 'arrival-observed', supersedesInterrupted };
      },
      waitForScene: async () => {},
    });
    const result = await runner.run(tile(5), abort.signal);
    assert.equal(result.status, supersedesInterrupted ? 'cancelled' : 'unknown');
    assert.equal(
      result.reason,
      supersedesInterrupted ? 'cancelled-after-settled-action' : 'interrupted-walk-unresolved',
    );
    assert.equal(calls, 2);
  }
});

test('a refusal after an interrupted walk does not imply the earlier walk stopped', async () => {
  let calls = 0;
  const runner = new JourneyRunner({
    plan: () => walk(calls),
    execute: async () =>
      ++calls === 1
        ? { status: 'interrupted', reason: 'observation-invalidated' }
        : { status: 'refused', reason: 'server-refused' },
    waitForScene: async () => {},
  });
  assert.deepEqual(await runner.run(tile(5), new AbortController().signal), {
    status: 'unknown',
    reason: 'interrupted-walk-unresolved',
  });
});

test('no-route progress retains copied bounded observed diagnostics', async () => {
  const diagnostics = {
    target: 'not-walkable-or-masked',
    openableDoors: 1,
    attributableDoors: 0,
    interactionGoals: 1,
    interactionSides: ['north'],
  };
  const position = tile(0);
  const runner = new JourneyRunner({
    plan: () => ({
      kind: 'unavailable',
      reason: 'no-route-in-observed-scene',
      evidence: { position, diagnostics },
    }),
    execute: async () => assert.fail('must not dispatch'),
  });
  assert.deepEqual(await runner.run(tile(5), new AbortController().signal), {
    status: 'unknown',
    reason: 'no-route-in-observed-scene',
  });
  position.x = 999;
  diagnostics.openableDoors = 999;
  diagnostics.interactionSides.push('south');
  const view = runner.progress.read();
  assert.equal(view.events[0].update.position.x, 0);
  assert.equal(view.events[0].update.diagnostics.openableDoors, 1);
  assert.deepEqual(view.events[0].update.diagnostics.interactionSides, ['north']);
  view.events[0].update.diagnostics.openableDoors = 5;
  view.events[0].update.diagnostics.interactionSides.push('west');
  assert.equal(runner.progress.read().events[0].update.diagnostics.openableDoors, 1);
  assert.deepEqual(runner.progress.read().events[0].update.diagnostics.interactionSides, ['north']);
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

test('reports bounded scene waits with the last observed position', async () => {
  let plans = 0;
  const runner = new JourneyRunner({
    plan: () => {
      plans++;
      if (plans === 1) return walk(0);
      if (plans === 2) return { kind: 'unavailable', reason: 'scene-or-position-unavailable' };
      return { kind: 'arrived', position: tile(1) };
    },
    execute: async () => ({ status: 'interrupted', reason: 'observation-invalidated' }),
    waitForScene: async () => {},
  });
  assert.equal((await runner.run(tile(1), new AbortController().signal)).status, 'completed');
  const waits = runner.progress
    .read()
    .events.filter(({ update }) => update.type === 'waiting-for-scene');
  assert.equal(waits.length, 2);
  assert.deepEqual(
    waits.map(({ update }) => update.position),
    [tile(0), tile(0)],
  );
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

test('waits boundedly for scene refresh after a confirmed transition', async () => {
  let plans = 0;
  let waits = 0;
  let actions = 0;
  const runner = new JourneyRunner({
    plan: () => {
      plans++;
      if (plans === 1)
        return { kind: 'transition', position: tile(0), target: tile(1), id: 7, option: 1 };
      if (plans <= 3) return { kind: 'unavailable', reason: 'scene-or-position-unavailable' };
      return { kind: 'arrived', position: tile(2) };
    },
    execute: async () => {
      actions++;
      return done;
    },
    waitForScene: async () => {
      waits++;
    },
  });
  assert.equal((await runner.run(tile(2), new AbortController().signal)).status, 'completed');
  assert.equal(actions, 1);
  assert.equal(waits, 2);
});

test('scene refresh waiting is bounded and never retries an unknown action', async () => {
  let plans = 0;
  let waits = 0;
  const runner = new JourneyRunner({
    plan: () => (++plans === 1 ? walk(0) : { kind: 'unavailable', reason: 'scene-unavailable' }),
    execute: async () => done,
    waitForScene: async () => {
      waits++;
    },
  });
  assert.deepEqual(await runner.run(tile(2), new AbortController().signal), {
    status: 'unknown',
    reason: 'scene-unavailable',
  });
  assert.equal(waits, 20);
  let retries = 0;
  const uncertain = new JourneyRunner({
    plan: () => walk(0),
    execute: async () => ({ status: 'unknown', reason: 'deadline' }),
    waitForScene: async () => {
      retries++;
    },
  });
  assert.equal((await uncertain.run(tile(2), new AbortController().signal)).status, 'unknown');
  assert.equal(retries, 0);
});

test('stops when the same observed position keeps producing the same next step', async () => {
  let executed = 0;
  const runner = new JourneyRunner({
    plan: () => walk(0),
    execute: async () => {
      executed++;
      return done;
    },
  });
  assert.deepEqual(await runner.run(tile(9), new AbortController().signal), {
    status: 'unknown',
    reason: 'no-progress-detected',
  });
  assert.equal(executed, 2);
});

test('an interrupted walk waits, then replans from the next observation within a bound', async () => {
  let position = 0;
  let waits = 0;
  const outcomes = [{ status: 'interrupted', reason: 'observation-invalidated' }, done, done];
  const runner = new JourneyRunner({
    plan: () => (position >= 3 ? { kind: 'arrived', position: tile(3) } : walk(position)),
    execute: async () => {
      position++;
      return outcomes.shift();
    },
    waitForScene: async () => {
      waits++;
    },
  });
  assert.equal((await runner.run(tile(3), new AbortController().signal)).status, 'completed');
  assert.equal(waits, 1);
  const endless = new JourneyRunner({
    plan: () => walk(Math.random()),
    execute: async () => ({ status: 'interrupted', reason: 'observation-invalidated' }),
  });
  assert.equal(
    (await endless.run(tile(9), new AbortController().signal)).reason,
    'action-budget-exhausted',
  );
});
