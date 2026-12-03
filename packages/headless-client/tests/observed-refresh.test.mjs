import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasObservedRefreshEvidence } from '../src/navigation/observed-refresh.ts';

const centerZone = { x: 3200, z: 3200 };
const resets = () =>
  Array.from({ length: 7 }, (_, x) =>
    Array.from({ length: 7 }, (_, z) => ({
      kind: 'reset',
      zone: { x: centerZone.x + (x - 3) * 8, z: centerZone.z + (z - 3) * 8, level: 0 },
    })),
  ).flat();
const candidate = { status: 'candidate', zones: 49 };
const boundary = { kind: 'player-update-boundary' };
const location = { kind: 'location', change: { x: 3200, z: 3200, level: 0 } };
const journal = (events) => ({
  status: 'available',
  origin: { x: 3152, z: 3152 },
  centerZone,
  level: 0,
  events,
});

test('requires each surrounding reset followed by a player-update marker', () => {
  assert.equal(hasObservedRefreshEvidence(candidate, journal([...resets(), boundary])), true);
  assert.equal(hasObservedRefreshEvidence(candidate, journal(resets())), false);
  assert.equal(
    hasObservedRefreshEvidence(candidate, journal([...resets().slice(1), boundary])),
    false,
  );
  assert.equal(
    hasObservedRefreshEvidence({ ...candidate, zones: 48 }, journal([...resets(), boundary])),
    false,
  );
  assert.equal(hasObservedRefreshEvidence(candidate, { status: 'stale' }), false);
});

test('does not accept an old marker after a newer reset or location change', () => {
  assert.equal(
    hasObservedRefreshEvidence(candidate, journal([...resets(), boundary, resets()[0]])),
    false,
  );
  assert.equal(
    hasObservedRefreshEvidence(candidate, journal([...resets(), boundary, location])),
    false,
  );
  assert.equal(
    hasObservedRefreshEvidence(candidate, journal([...resets(), boundary, location, boundary])),
    true,
  );
  assert.equal(
    hasObservedRefreshEvidence(candidate, journal([...resets(), boundary, { kind: 'unexpected' }])),
    false,
  );
});

test('rejects a wrong-level or duplicate replacement for an expected zone', () => {
  const wrongLevel = resets();
  wrongLevel[0] = { ...wrongLevel[0], zone: { ...wrongLevel[0].zone, level: 1 } };
  assert.equal(hasObservedRefreshEvidence(candidate, journal([...wrongLevel, boundary])), false);
  const duplicate = resets();
  duplicate[0] = duplicate[1];
  assert.equal(hasObservedRefreshEvidence(candidate, journal([...duplicate, boundary])), false);
});

test('requires the exact observed window when the build area clips surrounding zones', () => {
  const clipped = resets().filter(({ zone }) => zone.x >= 3200 && zone.z >= 3200);
  const view = { ...journal([...clipped, boundary]), origin: { x: 3200, z: 3200 } };
  assert.equal(clipped.length, 16);
  assert.equal(hasObservedRefreshEvidence({ status: 'candidate', zones: 16 }, view), true);
  assert.equal(
    hasObservedRefreshEvidence(
      { status: 'candidate', zones: 15 },
      { ...view, events: [...clipped.slice(1), boundary] },
    ),
    false,
  );
  assert.equal(
    hasObservedRefreshEvidence(
      { status: 'candidate', zones: 17 },
      { ...view, events: [...clipped, resets()[0], boundary] },
    ),
    false,
  );
});
