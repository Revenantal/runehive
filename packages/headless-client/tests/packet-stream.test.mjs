import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PacketStream } from '../src/protocol/packet-stream.ts';

const defs = new Map([
  [3, { name: 'FIXED', length: 2 }],
  [4, { name: 'VAR', length: -2 }],
]);
/** Makes a deterministic stream that records cipher consumption. */
function makeStream() {
  let calls = 0;
  const stream = new PacketStream(
    {
      get nextInt() {
        calls++;
        return 7;
      },
    },
    defs,
    8,
  );
  return { stream, calls: () => calls };
}

test('reassembles fragmented frames and advances the cipher once per packet', () => {
  const { stream, calls } = makeStream();
  const packets = [];
  for (const byte of [10, 8, 9, 11, 0, 3, 1, 2, 3])
    packets.push(...stream.push(Uint8Array.of(byte)));
  assert.deepEqual(
    packets.map((p) => [p.name, [...p.payload]]),
    [
      ['FIXED', [8, 9]],
      ['VAR', [1, 2, 3]],
    ],
  );
  assert.equal(calls(), 2);
  assert.equal(stream.error, null);
});

test('unknown and oversized packets stop framing permanently', () => {
  const one = makeStream().stream;
  assert.deepEqual(one.push(Uint8Array.of(8)), []);
  assert.equal(one.error, 'UNKNOWN_PACKET');
  assert.deepEqual(one.push(Uint8Array.of(10, 1, 2)), []);
  const two = makeStream().stream;
  two.push(Uint8Array.of(11, 0, 9));
  assert.equal(two.error, 'PACKET_TOO_LARGE');
  assert.throws(() => new PacketStream({ nextInt: 0 }, defs, -1), /INVALID_PACKET_LIMIT/);
});

test('reports an incomplete frame until its final byte arrives', () => {
  const { stream } = makeStream();
  assert.equal(stream.incomplete, false);
  stream.push(Uint8Array.of(10));
  assert.equal(stream.incomplete, true);
  stream.push(Uint8Array.of(8));
  assert.equal(stream.incomplete, true);
  stream.push(Uint8Array.of(9));
  assert.equal(stream.incomplete, false);
});
