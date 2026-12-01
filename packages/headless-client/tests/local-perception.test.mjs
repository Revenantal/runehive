import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SceneFreshness } from '../src/navigation/scene-freshness.ts';
import { localPerception, localPerceptionRadius } from '../src/navigation/local-perception.ts';

const origin = { x: 3200, z: 3200 };
const known = (x, z, level = 0) => ({ status: 'known', tile: { x, z, level } });

test('covers only a bounded square around the observed position', () => {
  const coverage = localPerception(new SceneFreshness(), origin, known(3232, 3232));
  assert.ok(coverage);
  assert.equal(coverage.level, 0);
  const at = (x, z) => coverage.observed[x * 64 + z];
  assert.equal(at(32, 32), 1);
  assert.equal(at(32 + localPerceptionRadius, 32 - localPerceptionRadius), 1);
  assert.equal(at(32 + localPerceptionRadius + 1, 32), 0);
  assert.equal(at(32, 32 - localPerceptionRadius - 1), 0);
  assert.equal(at(0, 0), 0);
});

test('clamps at the region edge and refuses unknown or outside positions', () => {
  const freshness = new SceneFreshness();
  const edge = localPerception(freshness, origin, known(3200, 3263));
  assert.ok(edge);
  assert.equal(edge.observed[0 * 64 + 63], 1);
  assert.equal(localPerception(freshness, origin, { status: 'unknown' }), null);
  assert.equal(localPerception(freshness, origin, { status: 'stale' }), null);
  assert.equal(localPerception(freshness, origin, known(3264, 3200)), null);
  assert.equal(localPerception(freshness, origin, known(3199, 3200)), null);
});

test('coverage expires with scene changes and disconnects', () => {
  const freshness = new SceneFreshness();
  const coverage = localPerception(freshness, origin, known(3232, 3232, 1));
  assert.ok(coverage);
  assert.equal(coverage.level, 1);
  assert.equal(coverage.ticket.isCurrent(), true);
  freshness.onPacket('LOC_DEL');
  assert.equal(coverage.ticket.isCurrent(), false);
  freshness.disconnect();
  assert.equal(localPerception(freshness, origin, known(3232, 3232)), null);
});
