import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SceneJournal } from '../src/navigation/scene-journal.ts';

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

test('losing initial events, timed changes, level changes and overflow invalidate collection', () => {
  const early = new SceneJournal();
  early.accept(rebuild, unknown);
  early.accept(packet('UPDATE_ZONE_FULL_FOLLOWS', [0, 0]), unknown);
  assert.equal(early.snapshot().status, 'stale');
  early.accept(packet('PLAYER_INFO'), known);
  assert.equal(early.snapshot().status, 'stale');
  early.accept(rebuild, unknown);
  early.accept(packet('PLAYER_INFO'), known);
  assert.equal(early.snapshot().status, 'available');
  early.accept(packet('PLAYER_INFO'), { status: 'known', tile: { ...known.tile, level: 1 } });
  assert.equal(early.snapshot().status, 'stale');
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

test('crossing a zone invalidates old update coverage even on the same level', () => {
  const journal = new SceneJournal();
  journal.accept(rebuild, unknown);
  journal.accept(packet('PLAYER_INFO'), known);
  journal.accept(packet('PLAYER_INFO'), { status: 'known', tile: { ...known.tile, x: 3256 } });
  assert.equal(journal.snapshot().status, 'stale');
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
