import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeZoneWindow } from '../src/navigation/active-zone-window.ts';
import { observeLocations } from '../src/navigation/observed-locations.ts';
import { hasObservedRefreshEvidence } from '../src/navigation/observed-refresh.ts';

const origin = { x: 3200, z: 3200 };
const start = { x: 3248, z: 3248 };
const east = { x: 3256, z: 3248 };
const boundary = { kind: 'player-update-boundary' };
const reset = (zone) => ({ kind: 'reset', zone });
const shift = (from, to) => ({ kind: 'zone-window-shift', from, to });
const zones = (center) => activeZoneWindow(origin, center, 0);
const key = (zone) => `${zone.x}:${zone.z}`;
const entering = (from, to) => {
  const prior = new Set(zones(from).map(key));
  return zones(to)
    .filter((zone) => !prior.has(key(zone)))
    .map(reset);
};
const snapshot = (centerZone, events) => ({
  status: 'available',
  origin,
  centerZone,
  level: 0,
  events,
});
const candidate = { status: 'candidate', zones: 49 };

test('only current zones contribute, and re-entry resets their projected state', () => {
  const location = { id: 1, x: 24, z: 48, level: 0, shape: 10, rotation: 0 };
  const assets = { regions: [{ dx: 0, dz: 0, placements: [location] }] };
  const initial = [
    ...zones(start).map(reset),
    { kind: 'location', change: { ...location, x: 3224, z: 3248, id: null } },
    boundary,
  ];
  const forward = [...initial, shift(start, east), ...entering(start, east), boundary];
  const afterShift = observeLocations(assets, snapshot(east, forward), origin, 0);
  assert.equal(afterShift.status, 'observed');
  assert.equal(afterShift.zones.length, 49);
  assert.equal(afterShift.zoneMap.has('3224:3248'), false);
  const incomplete = snapshot(start, [...forward, shift(east, start), boundary]);
  assert.equal(hasObservedRefreshEvidence(candidate, incomplete), false);
  const returned = snapshot(start, [...incomplete.events, ...entering(east, start), boundary]);
  assert.equal(hasObservedRefreshEvidence(candidate, returned), true);
  const afterReturn = observeLocations(assets, returned, origin, 0);
  assert.equal(afterReturn.status, 'observed');
  assert.equal(
    afterReturn.locations.some((item) => item.id === 1 && item.x === 3224),
    true,
  );
});
