import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ZoneDecoder } from '../src/protocol/zone-decoder.ts';
import { ZoneProjection } from '../src/navigation/zone-projection.ts';

const packet = (name, bytes) => ({ opcode: 0, name, payload: Uint8Array.from(bytes) });
const original = { x: 3201, z: 3202, level: 0, shape: 10, rotation: 0, id: 7 };

test('projects reset and ordered changes only after an externally confirmed boundary', () => {
  const decoder = new ZoneDecoder(3200, 3200, 0);
  const projection = new ZoneProjection([original], [{ x: 3200, z: 3200, level: 0 }]);
  const consume = (input) => {
    for (const event of decoder.apply(input)) {
      if (event.kind === 'reset') projection.reset(event.zone);
      if (event.kind === 'location') projection.apply(event.change);
      if (event.kind === 'unsupported-timed-change' || event.kind === 'rebuild')
        projection.invalidate();
    }
  };
  consume(packet('UPDATE_ZONE_FULL_FOLLOWS', [0, 0]));
  consume(packet('UPDATE_ZONE_PARTIAL_ENCLOSED', [0, 0, 138, 0x12, 40, 0, 9]));
  assert.equal(projection.snapshot(), null);
  projection.confirmBoundary();
  assert.equal(projection.snapshot()[0].id, 9);
  consume(packet('UPDATE_ZONE_FULL_FOLLOWS', [0, 0]));
  assert.equal(projection.snapshot(), null);
  projection.confirmBoundary();
  assert.equal(projection.snapshot()[0].id, 7);
  consume(packet('UPDATE_ZONE_PARTIAL_ENCLOSED', [0, 0, 176, ...new Uint8Array(14)]));
  assert.equal(projection.snapshot(), null);
});
