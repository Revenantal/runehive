import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Isaac } from '../src/protocol/isaac.ts';
import { openSession } from '../src/session/client-session.ts';

const inputs = {
  account: 'fixture',
  password: 'synthetic',
  deviceId: 1,
  checksums: new Uint8Array(40),
  clientSeed: Uint8Array.of(0, 0, 0, 1, 0, 0, 0, 2),
};
/** Supplies a fake server transport with a deterministic login response. */
function fake() {
  const replies = [
    new Uint8Array(9),
    Uint8Array.of(0, 0, 0, 3, 0, 0, 0, 4),
    Uint8Array.of(2),
    Uint8Array.of(0, 0),
  ];
  return {
    writes: [],
    closed: false,
    receiver: null,
    failure: null,
    async readExactly() {
      return replies.shift();
    },
    async write(data) {
      this.writes.push([...data]);
    },
    close() {
      this.closed = true;
    },
    watchFailure(listener) {
      this.failure = listener;
    },
    startStreaming(receiver) {
      this.receiver = receiver;
    },
  };
}
/** Encodes one absolute local position in a player update. */
function teleport(localX = 50) {
  const bits = [
    [1, 1],
    [3, 2],
    [0, 2],
    [localX, 7],
    [40, 7],
    [0, 2],
  ]
    .map(([n, size]) => n.toString(2).padStart(size, '0'))
    .join('');
  return Array.from({ length: Math.ceil(bits.length / 8) }, (_, i) =>
    parseInt(bits.slice(i * 8, i * 8 + 8).padEnd(8, '0'), 2),
  );
}

test('composes login, incoming frames, keepalive and disconnect freshness', async () => {
  const transport = fake();
  const signal = new AbortController().signal;
  const opened = await openSession(transport, inputs, signal);
  assert.equal(opened.status, 'accepted');
  assert.deepEqual(opened.session.position(), { status: 'unknown' });
  const cipher = new Isaac([51, 52, 53, 54]);
  const payload = teleport();
  transport.receiver(
    Uint8Array.from([
      (231 + cipher.nextInt) & 255,
      1,
      150,
      1,
      151,
      (167 + cipher.nextInt) & 255,
      0,
      payload.length,
      ...payload,
    ]),
  );
  assert.deepEqual(opened.session.position(), {
    status: 'known',
    tile: { x: 3250, z: 3248, level: 0 },
  });
  await opened.session.keepAlive(signal);
  const outgoing = new Isaac([1, 2, 3, 4]);
  assert.deepEqual(transport.writes[2], [(120 + outgoing.nextInt) & 255]);
  transport.failure('TRANSPORT_CLOSED');
  assert.deepEqual(opened.session.position(), { status: 'stale' });
  await assert.rejects(opened.session.keepAlive(signal), /SESSION_CLOSED/);
});

test('movement remains unavailable until a reconciled scene provider is supplied', async () => {
  const transport = fake();
  const signal = new AbortController().signal;
  const opened = await openSession(transport, inputs, signal);
  const cipher = new Isaac([51, 52, 53, 54]);
  const payload = teleport();
  transport.receiver(
    Uint8Array.from([
      (231 + cipher.nextInt) & 255,
      1,
      150,
      1,
      151,
      (167 + cipher.nextInt) & 255,
      0,
      payload.length,
      ...payload,
    ]),
  );
  const result = await opened.session.moveTo({ x: 3251, z: 3248, level: 0 }, signal);
  assert.equal(result.reason, 'scene-or-position-unavailable');
  assert.equal(transport.writes.length, 2);
});

test('coordinates a synthetic safe scene with encoded movement and observed arrival', async () => {
  const transport = fake();
  const signal = new AbortController().signal;
  const grid = { blocked: new Uint8Array(4096), edges: new Uint8Array(4096) };
  const sceneProvider = (freshness) => ({
    origin: { x: 3200, z: 3200 },
    level: 0,
    grid,
    ticket: freshness.commitCapture(freshness.beginCapture(), true),
  });
  const opened = await openSession(transport, inputs, signal, sceneProvider);
  const cipher = new Isaac([51, 52, 53, 54]);
  const initial = teleport();
  transport.receiver(
    Uint8Array.from([
      (231 + cipher.nextInt) & 255,
      1,
      150,
      1,
      151,
      (167 + cipher.nextInt) & 255,
      0,
      initial.length,
      ...initial,
    ]),
  );
  const movement = opened.session.moveTo({ x: 3251, z: 3248, level: 0 }, signal);
  await Promise.resolve();
  assert.equal(transport.writes.length, 3);
  assert.deepEqual(await opened.session.requestLogout(signal), { status: 'unknown' });
  const arrived = teleport(51);
  transport.receiver(
    Uint8Array.from([(167 + cipher.nextInt) & 255, 0, arrived.length, ...arrived]),
  );
  assert.deepEqual(await movement, { status: 'completed', reason: 'arrival-observed' });
});
