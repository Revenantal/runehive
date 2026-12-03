import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeZoneWindow } from '../src/navigation/active-zone-window.ts';
import { hasObservedRefreshEvidence } from '../src/navigation/observed-refresh.ts';

const origin = { x: 3200, z: 3200 };
const start = { x: 3248, z: 3248 };
const east = { x: 3256, z: 3248 };
const candidate = { status: 'candidate', zones: 49 };
const boundary = { kind: 'player-update-boundary' };
const reset = (zone) => ({ kind: 'reset', zone });
const zones = (center) => activeZoneWindow(origin, center, 0);
const key = (zone) => `${zone.x}:${zone.z}`;
const entering = (from, to) => {
  const prior = new Set(zones(from).map(key));
  return zones(to)
    .filter((zone) => !prior.has(key(zone)))
    .map(reset);
};
const shift = (from, to) => ({ kind: 'zone-window-shift', from, to });
const snapshot = (centerZone, events) => ({
  status: 'available',
  origin,
  centerZone,
  level: 0,
  events,
});
const initial = [...zones(start).map(reset), boundary];

test('shifted history needs each entering reset and a subsequent boundary', () => {
  const entered = entering(start, east);
  const events = [...initial, shift(start, east), boundary, ...entered];
  assert.equal(hasObservedRefreshEvidence(candidate, snapshot(east, events)), false);
  assert.equal(hasObservedRefreshEvidence(candidate, snapshot(east, [...events, boundary])), true);
  assert.equal(
    hasObservedRefreshEvidence(candidate, snapshot(east, [...events.slice(0, -1), boundary])),
    false,
  );
});

test('a left and re-entered zone cannot reuse an old reset', () => {
  const forward = [...initial, shift(start, east), ...entering(start, east), boundary];
  const back = [...forward, shift(east, start), boundary];
  assert.equal(hasObservedRefreshEvidence(candidate, snapshot(start, back)), false);
  assert.equal(
    hasObservedRefreshEvidence(
      candidate,
      snapshot(start, [...back, ...entering(east, start), boundary]),
    ),
    true,
  );
});

test('rejects inconsistent shifts, centers and unrefreshed location updates', () => {
  const valid = [...initial, shift(start, east), ...entering(start, east), boundary];
  assert.equal(hasObservedRefreshEvidence(candidate, snapshot(start, valid)), false);
  assert.equal(
    hasObservedRefreshEvidence(
      candidate,
      snapshot(east, [
        ...initial,
        shift({ x: start.x + 8, z: start.z }, east),
        ...entering(start, east),
        boundary,
      ]),
    ),
    false,
  );
  const incoming = entering(start, east)[0].zone;
  assert.equal(
    hasObservedRefreshEvidence(
      candidate,
      snapshot(east, [
        ...initial,
        shift(start, east),
        { kind: 'location', change: { ...incoming } },
        ...entering(start, east),
        boundary,
      ]),
    ),
    false,
  );
});
