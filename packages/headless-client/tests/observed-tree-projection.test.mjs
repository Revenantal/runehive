import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ZoneDecoder } from '../src/protocol/zone-decoder.ts';
import { ZoneProjection } from '../src/navigation/zone-projection.ts';

// Synthetic encoding of the bounded observation in research note 30, not a recorded packet.
test('projects the observed tree replacement and invalidates a stale snapshot until a boundary', () => {
  const decoder = new ZoneDecoder(3200, 3200, 0);
  const projection = new ZoneProjection(
    [{ id: 1276, x: 3246, z: 3259, level: 0, shape: 10, rotation: 0 }],
    [{ x: 3240, z: 3256, level: 0 }],
  );
  const packet = (name, data) => ({ opcode: 0, name, payload: Uint8Array.from(data) });
  for (const event of decoder.apply(packet('UPDATE_ZONE_FULL_FOLLOWS', [40, 56])))
    if (event.kind === 'reset') projection.reset(event.zone);
  projection.confirmBoundary();
  const before = projection.snapshot();
  assert.equal(before[0].id, 1276);
  for (const event of decoder.apply(
    packet('UPDATE_ZONE_PARTIAL_ENCLOSED', [40, 56, 138, 0x63, 42, 5, 62]),
  ))
    if (event.kind === 'location') projection.apply(event.change);
  assert.equal(projection.snapshot(), null);
  projection.confirmBoundary();
  assert.deepEqual(projection.snapshot(), [
    { id: 1342, x: 3246, z: 3259, level: 0, shape: 10, rotation: 2 },
  ]);
  assert.equal(before[0].id, 1276);
});
