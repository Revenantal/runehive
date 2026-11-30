import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ZoneDecoder } from '../src/protocol/zone-decoder.ts';

const packet = (name, bytes) => ({ opcode: 0, name, payload: Uint8Array.from(bytes) });

test('decodes refresh then an individual location change in the current zone', () => {
  const decoder = new ZoneDecoder(3200, 3200, 0);
  assert.deepEqual(decoder.apply(packet('UPDATE_ZONE_FULL_FOLLOWS', [8, 16])), [
    { kind: 'reset', zone: { x: 3208, z: 3216, level: 0 } },
  ]);
  assert.deepEqual(decoder.apply(packet('LOC_ADD_CHANGE', [0x23, 41, 1, 2])), [
    { kind: 'location', change: { x: 3210, z: 3219, level: 0, shape: 10, rotation: 1, id: 258 } },
  ]);
  assert.deepEqual(decoder.apply(packet('LOC_DEL', [0x23, 40])), [
    { kind: 'location', change: { x: 3210, z: 3219, level: 0, shape: 10, rotation: 0, id: null } },
  ]);
});

test('decodes enclosed operations in wire order and keeps their zone context', () => {
  const decoder = new ZoneDecoder(3200, 3200, 0);
  const events = decoder.apply(
    packet('UPDATE_ZONE_PARTIAL_ENCLOSED', [8, 16, 138, 0x23, 40, 0, 5, 173, 0x23, 40]),
  );
  assert.equal(events.length, 2);
  assert.equal(events[0].change.id, 5);
  assert.equal(events[1].change.id, null);
  assert.equal(decoder.apply(packet('LOC_DEL', [0x23, 40]))[0].change.x, 3210);
});

test('signals timed changes and rebuilds without inventing their effects', () => {
  const decoder = new ZoneDecoder(3200, 3200, 0);
  decoder.apply(packet('UPDATE_ZONE_PARTIAL_FOLLOWS', [8, 16]));
  assert.deepEqual(decoder.apply(packet('P_LOCMERGE', new Uint8Array(14))), [
    { kind: 'unsupported-timed-change' },
  ]);
  assert.deepEqual(decoder.apply(packet('REBUILD_NORMAL', [0, 0, 0, 0])), [{ kind: 'rebuild' }]);
  assert.throws(() => decoder.apply(packet('PLAYER_INFO', [])), /ZONE_DECODER_INVALID/);
});

test('fails permanently on malformed headers, unknown or truncated operations, and unsupported shapes', () => {
  for (const input of [
    packet('UPDATE_ZONE_FULL_FOLLOWS', [1, 0]),
    packet('UPDATE_ZONE_PARTIAL_ENCLOSED', [0, 0, 255]),
    packet('UPDATE_ZONE_PARTIAL_ENCLOSED', [0, 0, 138, 0]),
    packet('UPDATE_ZONE_PARTIAL_ENCLOSED', [0, 0, 173, 0, 92]),
    packet('LOC_DEL', [0, 0]),
  ]) {
    const decoder = new ZoneDecoder(3200, 3200, 0);
    assert.throws(() => decoder.apply(input), /INVALID_ZONE_PACKET/);
    assert.throws(() => decoder.apply(packet('PLAYER_INFO', [])), /ZONE_DECODER_INVALID/);
  }
});
