import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JourneyProgress } from '../src/navigation/journey-progress.ts';

const tile = (x, z) => ({ x, z, level: 0 });

test('reports observed obstacles separately from searching and the final outcome', () => {
  const journey = new JourneyProgress();
  journey.append({ type: 'started', position: tile(1, 1), destination: tile(10, 10) });
  journey.append({ type: 'obstacle-observed', position: tile(2, 1), obstacle: tile(3, 1) });
  journey.append({ type: 'searching', position: tile(2, 1) });
  const progress = journey.read(1);
  assert.deepEqual(
    progress.events.map(({ seq }) => seq),
    [2, 3],
  );
  assert.deepEqual(
    progress.events.map(({ update }) => update.type),
    ['obstacle-observed', 'searching'],
  );
  assert.equal(progress.result, null);
  journey.append({ type: 'route-found', position: tile(2, 1) });
  journey.finish({ status: 'completed', reason: 'arrival-observed' });
  assert.deepEqual(journey.read(3).result, { status: 'completed', reason: 'arrival-observed' });
});

test('bounded retention reports gaps and preserves the terminal result', () => {
  const journey = new JourneyProgress(2);
  for (let x = 1; x <= 3; x++) journey.append({ type: 'position-observed', position: tile(x, 1) });
  journey.finish({ status: 'unknown', reason: 'action-outcome-unknown' });
  const all = journey.read();
  assert.equal(all.missed, true);
  assert.deepEqual(
    all.events.map(({ seq }) => seq),
    [2, 3],
  );
  assert.equal(all.result.status, 'unknown');
  assert.equal(journey.read(1).missed, false);
  assert.deepEqual(journey.read(3).events, []);
});

test('progress copies input and output and journeys have independent lifetimes', () => {
  const a = new JourneyProgress();
  const b = new JourneyProgress();
  const position = tile(1, 2);
  a.append({ type: 'obstacle-observed', position, obstacle: tile(3, 4) });
  position.x = 42;
  const first = a.read();
  first.events[0].update.position.x = 33;
  first.events[0].update.obstacle.x = 33;
  assert.deepEqual(a.read().events[0].update.position, tile(1, 2));
  assert.deepEqual(a.read().events[0].update.obstacle, tile(3, 4));
  assert.deepEqual(b.read().events, []);
  a.finish({ status: 'cancelled', reason: 'requested' });
  assert.equal(b.read().result, null);
  assert.throws(
    () => a.append({ type: 'searching', position: tile(1, 1) }),
    /JOURNEY_ALREADY_FINISHED/,
  );
  assert.throws(
    () => a.finish({ status: 'completed', reason: 'late' }),
    /JOURNEY_ALREADY_FINISHED/,
  );
});

test('invalid capacities, cursors and terminal results are rejected', () => {
  assert.throws(() => new JourneyProgress(0), /INVALID_JOURNEY_PROGRESS_CAPACITY/);
  assert.throws(() => new JourneyProgress(1025), /INVALID_JOURNEY_PROGRESS_CAPACITY/);
  const journey = new JourneyProgress();
  assert.throws(() => journey.read(-1), /INVALID_JOURNEY_CURSOR/);
  assert.throws(() => journey.read(1), /INVALID_JOURNEY_CURSOR/);
  assert.throws(() => journey.finish({ status: 'unknown', reason: '' }), /INVALID_JOURNEY_RESULT/);
  assert.throws(
    () => journey.finish({ status: 'unknown', reason: 'a'.repeat(129) }),
    /INVALID_JOURNEY_RESULT/,
  );
});
