import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { Isaac } from '../../packages/headless-client/src/protocol/isaac.ts';
import { openHostSession } from '../../packages/headless-client/src/index.ts';
import { PacketStream } from '../../packages/headless-client/src/protocol/packet-stream.ts';
import { SERVER_PACKETS } from '../../packages/headless-client/src/protocol/server-packets.ts';
import { createMirrorTransport } from '../../tools/headless-monitor/mirror-stream.mjs';

const client = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8);
const server = Uint8Array.of(9, 10, 11, 12, 13, 14, 15, 16);
function fake() {
  let receiver;
  let failure;
  let read = 0;
  let closed = false;
  return {
    async readExactly() {
      return [new Uint8Array(9), server, Uint8Array.of(2), new Uint8Array(2)][read++];
    },
    async write() {},
    close() {
      closed = true;
    },
    watchFailure(fn) {
      failure = fn;
    },
    startStreaming(fn) {
      receiver = fn;
    },
    receive(bytes) {
      receiver(bytes);
    },
    fail() {
      failure('TRANSPORT_CLOSED');
    },
    get closed() {
      return closed;
    },
  };
}
function encode(cipher, opcode, payload) {
  const length = SERVER_PACKETS.get(opcode).length;
  const prefix = length === -1 ? 1 : length === -2 ? 2 : 0;
  const bytes = Buffer.alloc(1 + prefix + payload.length);
  bytes[0] = (opcode + cipher.nextInt) & 255;
  if (prefix === 1) bytes[1] = payload.length;
  if (prefix === 2) bytes.writeUInt16BE(payload.length, 1);
  bytes.set(payload, 1 + prefix);
  return bytes;
}
function sourceCipher() {
  const a = Buffer.from(client);
  const b = Buffer.from(server);
  return new Isaac(
    [a.readInt32BE(0), a.readInt32BE(4), b.readInt32BE(0), b.readInt32BE(4)].map(
      (v) => (v + 50) | 0,
    ),
  );
}
async function begin(mirror, received = []) {
  const signal = new AbortController().signal;
  await mirror.transport.readExactly(9, signal);
  await mirror.transport.readExactly(8, signal);
  await mirror.transport.readExactly(1, signal);
  await mirror.transport.readExactly(2, signal);
  mirror.transport.watchFailure(() => {});
  mirror.transport.startStreaming((bytes) => received.push(...bytes));
}

test('mirrors fragmented ordered packets with a separate cipher and replay for late viewers', async () => {
  const original = fake();
  const mirror = createMirrorTransport(original, client);
  const received = [];
  const early = [];
  mirror.subscribe((event) => early.push(event));
  await begin(mirror, received);
  const cipher = sourceCipher();
  const wire = Buffer.concat([
    encode(cipher, 231, Uint8Array.of(1, 2, 3, 4)),
    encode(cipher, 161, Uint8Array.of(9, 10)),
    encode(cipher, 167, Uint8Array.of(20, 21, 22)),
  ]);
  for (const byte of wire) original.receive(Uint8Array.of(byte));
  assert.deepEqual(received, [...wire]);
  assert.equal(mirror.status(), 'recording');
  const late = [];
  mirror.subscribe((event) => late.push(event));
  assert.equal(late.length, 3);
  assert.equal(early.length, 3);
  assert.notDeepEqual([...late[0].bytes], [...wire.subarray(0, 5)]);
  const decoder = new PacketStream(new Isaac([50, 50, 50, 50]), SERVER_PACKETS, 65535);
  const decoded = late.flatMap((event) => decoder.push(event.bytes));
  assert.deepEqual(
    decoded.map((packet) => packet.opcode),
    [231, 161, 167],
  );
  assert.deepEqual([...decoded[2].payload], [20, 21, 22]);
  late[0].bytes.fill(0);
  const copy = [];
  mirror.subscribe((event) => copy.push(event));
  assert.notDeepEqual([...copy[0].bytes], [...late[0].bytes]);
  original.fail();
  assert.equal(mirror.status(), 'unavailable');
  assert.equal(early.at(-1).type, 'unavailable');
});

test('omitting the last-login notice preserves the viewer cipher and bot stream', async () => {
  const original = fake();
  const mirror = createMirrorTransport(original, client, 8 * 1024 * 1024, { omitLastLogin: true });
  const received = [];
  await begin(mirror, received);
  const cipher = sourceCipher();
  const loginLength = SERVER_PACKETS.get(91).length;
  assert.ok(loginLength >= 0);
  const wire = Buffer.concat([
    encode(cipher, 91, new Uint8Array(loginLength)),
    encode(cipher, 231, Uint8Array.of(1, 2, 3, 4)),
  ]);
  original.receive(wire);
  assert.deepEqual(received, [...wire]);
  const frames = [];
  mirror.subscribe((event) => frames.push(event));
  const decoder = new PacketStream(new Isaac([50, 50, 50, 50]), SERVER_PACKETS, 65535);
  assert.deepEqual(
    frames.flatMap((event) => decoder.push(event.bytes)).map((packet) => packet.opcode),
    [231],
  );
  assert.ok(!decoder.error);
});

test('overflow and unsupported packets disable the mirror without interfering with the session', async () => {
  for (const mode of ['overflow', 'unknown']) {
    const original = fake();
    const mirror = createMirrorTransport(original, client, 4);
    const received = [];
    await begin(mirror, received);
    const cipher = sourceCipher();
    const wire =
      mode === 'overflow'
        ? encode(cipher, 231, Uint8Array.of(1, 2, 3, 4))
        : Uint8Array.of((255 + cipher.nextInt) & 255);
    original.receive(wire);
    assert.equal(mirror.status(), 'unavailable');
    assert.deepEqual(received, [...wire]);
    const later = [];
    mirror.subscribe((event) => later.push(event));
    assert.deepEqual(later, [{ type: 'unavailable' }]);
    assert.equal(original.closed, false);
  }
});

test('composes with the real host session while preserving player observations', async () => {
  const original = fake();
  const mirror = createMirrorTransport(original, client);
  const result = await openHostSession(
    mirror.transport,
    {
      account: 'fixture',
      password: 'synthetic',
      deviceId: 1,
      checksums: new Uint8Array(40),
      clientSeed: client,
    },
    new AbortController().signal,
  );
  assert.equal(result.status, 'accepted');
  const bits = [
    [1, 1],
    [3, 2],
    [0, 2],
    [50, 7],
    [40, 7],
    [0, 2],
  ]
    .map(([value, width]) => value.toString(2).padStart(width, '0'))
    .join('');
  const player = Uint8Array.from(
    Array.from({ length: Math.ceil(bits.length / 8) }, (_, index) =>
      parseInt(bits.slice(index * 8, index * 8 + 8).padEnd(8, '0'), 2),
    ),
  );
  const cipher = sourceCipher();
  original.receive(
    Buffer.concat([
      encode(cipher, 231, Uint8Array.of(1, 150, 1, 151)),
      encode(cipher, 167, player),
    ]),
  );
  assert.deepEqual(result.session.player.position(), {
    status: 'known',
    tile: { x: 3250, z: 3248, level: 0 },
  });
  const mirrorFrames = [];
  mirror.subscribe((event) => mirrorFrames.push(event));
  const viewer = new PacketStream(new Isaac([50, 50, 50, 50]), SERVER_PACKETS, 65535);
  assert.deepEqual(
    mirrorFrames.flatMap((event) => viewer.push(event.bytes)).map((packet) => packet.opcode),
    [231, 167],
  );
  result.session.close();
  assert.equal(mirror.status(), 'unavailable');
});

test('rejects invalid seeds and limits without opening any transport', () => {
  const transport = fake();
  assert.throws(() => createMirrorTransport(transport, new Uint8Array(2)), /INVALID_MIRROR_SEED/);
  assert.throws(() => createMirrorTransport(transport, client, 0), /INVALID_MIRROR_LIMIT/);
  assert.equal(transport.closed, false);
});

test('timestamped replay snapshots are bounded prefixes, copied and invalidated with replay', async () => {
  const original = fake();
  let time = 1000;
  const mirror = createMirrorTransport(original, client, 1000, { now: () => time });
  await begin(mirror);
  const cipher = sourceCipher();
  original.receive(encode(cipher, 231, Uint8Array.of(1, 2, 3, 4)));
  time = 2000;
  original.receive(encode(cipher, 161, Uint8Array.of(9, 10)));
  assert.deepEqual(mirror.range(), {
    start: 1000,
    end: 2000,
    packets: 2,
    bytes: 9,
    maxPackets: 65536,
    maxBytes: 1000,
  });
  const first = mirror.snapshot(1000);
  assert.equal(first.length, 1);
  first[0].fill(0);
  const again = mirror.snapshot(1000);
  assert.notDeepEqual([...first[0]], [...again[0]]);
  assert.equal(mirror.snapshot(2000).length, 2);
  assert.equal(mirror.snapshot(999), null);
  assert.equal(mirror.snapshot(2001), null);
  original.fail();
  assert.equal(mirror.range(), null);
  assert.equal(mirror.snapshot(1000), null);
});

test('the bot own public message is added to the viewer replay as a local chat update', async () => {
  const { PublicChatTracker } =
    await import('../../packages/headless-client/src/state/public-chat.ts');
  const { packWord, unpackWord } =
    await import('../../packages/headless-client/src/protocol/word-pack.ts');
  const source = fake();
  const mirror = createMirrorTransport(source, client);
  await begin(mirror);
  const cipher = sourceCipher();
  // One real update: no local update, then two other players enter view.
  const entered = [
    '0',
    '00000000',
    '00000000010' + '00001' + '00001' + '0' + '0',
    '00000000011' + '00001' + '00001' + '0' + '0',
    '11111111111',
  ].join('');
  const padded = entered.padEnd(Math.ceil(entered.length / 8) * 8, '0');
  const real = Buffer.from(padded.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  source.receive(encode(cipher, 167, real));
  assert.equal(mirror.echoLocalChat(packWord('Hello there!')), true);
  const frames = [];
  mirror.subscribe((event) => event.type === 'frame' && frames.push(event.bytes));
  assert.equal(frames.length, 2);
  const viewer = new PacketStream(new Isaac([50, 50, 50, 50]), SERVER_PACKETS, 65535);
  const packets = viewer.push(Uint8Array.from(frames.flatMap((frame) => [...frame])));
  assert.deepEqual(
    packets.map((packet) => packet.opcode),
    [167, 167],
  );
  // The viewer's own decoder, which already knows the two players, reads the echo as local chat.
  const tracker = new PublicChatTracker();
  assert.deepEqual(tracker.apply(packets[0].payload), []);
  const echoed = tracker.apply(packets[1].payload);
  assert.equal(echoed.length, 1);
  assert.equal(echoed[0].source, 'local');
  assert.equal(unpackWord(echoed[0].packed).trimEnd(), 'Hello there!');
});
