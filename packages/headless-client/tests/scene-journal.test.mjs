import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SceneJournal } from '../src/navigation/scene-journal.ts';
import { activeZoneWindow } from '../src/navigation/active-zone-window.ts';
import { hasObservedRefreshEvidence } from '../src/navigation/observed-refresh.ts';

const packet = (name, data = []) => ({ opcode: 0, name, payload: Uint8Array.from(data) });
const known = { status: 'known', tile: { x: 3250, z: 3248, level: 0 } };
const unknown = { status: 'unknown' };
const rebuild = packet('REBUILD_NORMAL', [1, 150, 1, 151]);

test('captures ordered refresh, location change and candidate boundaries without claiming reconciliation', () => {
  const journal = new SceneJournal();
  journal.accept(rebuild, unknown);
  assert.equal(journal.snapshot().status, 'unknown');
  journal.accept(packet('PLAYER_INFO'), known);
  journal.accept(packet('UPDATE_ZONE_FULL_FOLLOWS', [40, 48]), known);
  journal.accept(packet('LOC_ADD_CHANGE', [0x23, 40, 0, 7]), known);
  journal.accept(packet('PLAYER_INFO'), known);
  const snapshot = journal.snapshot();
  assert.deepEqual(snapshot.origin, { x: 3200, z: 3208 });
  assert.deepEqual(
    snapshot.events.map((event) => event.kind),
    ['player-update-boundary', 'reset', 'location', 'player-update-boundary'],
  );
  snapshot.events[2].change.id = 999;
  assert.equal(journal.snapshot().events[2].change.id, 7);
});

test('losing initial events, timed changes and overflow invalidate collection', () => {
  const early = new SceneJournal();
  early.accept(rebuild, unknown);
  early.accept(packet('UPDATE_ZONE_FULL_FOLLOWS', [0, 0]), unknown);
  assert.equal(early.snapshot().status, 'stale');
  early.accept(packet('PLAYER_INFO'), known);
  assert.equal(early.snapshot().status, 'stale');
  early.accept(rebuild, unknown);
  early.accept(packet('PLAYER_INFO'), known);
  assert.equal(early.snapshot().status, 'available');
  const timed = new SceneJournal();
  timed.accept(rebuild, unknown);
  timed.accept(packet('PLAYER_INFO'), known);
  timed.accept(packet('UPDATE_ZONE_PARTIAL_FOLLOWS', [0, 0]), known);
  timed.accept(packet('P_LOCMERGE', new Uint8Array(14)), known);
  assert.equal(timed.snapshot().status, 'stale');
  const small = new SceneJournal(1);
  small.accept(rebuild, unknown);
  small.accept(packet('PLAYER_INFO'), known);
  small.accept(packet('PLAYER_INFO'), known);
  assert.equal(small.snapshot().status, 'stale');
});

test('adjacent zone crossings are recorded, while jumps start a new epoch', () => {
  const journal = new SceneJournal();
  journal.accept(rebuild, unknown);
  journal.accept(packet('PLAYER_INFO'), known);
  journal.accept(packet('PLAYER_INFO'), { status: 'known', tile: { ...known.tile, x: 3256 } });
  const snapshot = journal.snapshot();
  assert.equal(snapshot.status, 'available');
  assert.deepEqual(snapshot.centerZone, { x: 3256, z: 3248 });
  assert.deepEqual(snapshot.events[1], {
    kind: 'zone-window-shift',
    from: { x: 3248, z: 3248 },
    to: { x: 3256, z: 3248 },
  });
  snapshot.events[1].from.x = 1;
  assert.equal(journal.snapshot().events[1].from.x, 3248);
  journal.accept(packet('PLAYER_INFO'), { status: 'known', tile: { ...known.tile, x: 3280 } });
  const jumped = journal.snapshot();
  assert.equal(jumped.status, 'available');
  assert.deepEqual(jumped.centerZone, { x: 3280, z: 3248 });
  assert.deepEqual(
    jumped.events.map((event) => event.kind),
    ['player-update-boundary'],
    'earlier events are dropped; the new epoch needs its own zone resets',
  );
});

test('a level change starts a new epoch on the new level, which needs fresh resets', () => {
  const journal = new SceneJournal();
  journal.accept(rebuild, unknown);
  journal.accept(packet('PLAYER_INFO'), known);
  journal.accept(packet('UPDATE_ZONE_FULL_FOLLOWS', [40, 48]), known);
  const upstairs = { status: 'known', tile: { ...known.tile, level: 1 } };
  journal.accept(packet('PLAYER_INFO'), upstairs);
  assert.equal(journal.snapshot().level, 1);
  assert.deepEqual(
    journal.snapshot().events.map((event) => event.kind),
    ['player-update-boundary'],
  );
  journal.accept(packet('UPDATE_ZONE_FULL_FOLLOWS', [40, 48]), upstairs);
  const event = journal.snapshot().events.at(-1);
  assert.deepEqual(event.zone, { x: 3240, z: 3256, level: 1 });
});

test('shifted packet history needs new zone resets before it verifies', () => {
  const origin = { x: 3200, z: 3208 };
  const start = { x: 3248, z: 3248 };
  const east = { x: 3256, z: 3248 };
  const moved = { status: 'known', tile: { x: 3256, z: 3248, level: 0 } };
  const journal = new SceneJournal();
  const candidate = { status: 'candidate', zones: 49 };
  const zones = (center) => activeZoneWindow(origin, center, 0);
  const key = ({ x, z }) => `${x}:${z}`;
  const sendReset = (zone, position) =>
    journal.accept(
      packet('UPDATE_ZONE_FULL_FOLLOWS', [zone.x - origin.x, zone.z - origin.z]),
      position,
    );
  journal.accept(rebuild, unknown);
  journal.accept(packet('PLAYER_INFO'), known);
  zones(start).forEach((zone) => sendReset(zone, known));
  journal.accept(packet('PLAYER_INFO'), known);
  assert.equal(hasObservedRefreshEvidence(candidate, journal.snapshot()), true);
  journal.accept(packet('PLAYER_INFO'), moved);
  assert.equal(hasObservedRefreshEvidence(candidate, journal.snapshot()), false);
  const previous = new Set(zones(start).map(key));
  zones(east)
    .filter((zone) => !previous.has(key(zone)))
    .forEach((zone) => sendReset(zone, moved));
  assert.equal(hasObservedRefreshEvidence(candidate, journal.snapshot()), false);
  journal.accept(packet('PLAYER_INFO'), moved);
  assert.equal(hasObservedRefreshEvidence(candidate, journal.snapshot()), true);
  journal.accept(packet('PLAYER_INFO'), known);
  assert.equal(hasObservedRefreshEvidence(candidate, journal.snapshot()), false);
});

test('disconnect is permanent even if a later rebuild is supplied', () => {
  const journal = new SceneJournal();
  journal.accept(rebuild, unknown);
  journal.accept(packet('PLAYER_INFO'), known);
  journal.disconnect();
  journal.accept(rebuild, unknown);
  journal.accept(packet('PLAYER_INFO'), known);
  assert.equal(journal.snapshot().status, 'stale');
});
